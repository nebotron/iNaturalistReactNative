"""Score every organism group on iNaturalist records in 2 degree blocks never used in training. Arguments: model name, distance weight."""

import sys, numpy as np, pandas as pd, torch
from lib import Net, cf, pmap, rank
from scipy.spatial import cKDTree

name, beta = (sys.argv[1], float(sys.argv[2]))
torch.set_num_threads(4)
o = dict(np.load("work/obs.npz"))
p = dict(np.load("work/prep.npz"))
TX = o["taxa"]
X = np.load("work/X.npy", mmap_mode="r")
t = (
    pd.read_csv("dl/taxa/taxa.csv.gz", sep="\t", usecols=["taxon_id", "ancestry"])
    .set_index("taxon_id")
    .ancestry.reindex(TX)
    .fillna("")
    .astype(str)
)
G = {
    "Birds": 3,
    "Mammals": 40151,
    "Reptiles": 26036,
    "Amphibians": 20978,
    "Ray-finned fishes": 47178,
    "Insects": 47158,
    "Arachnids": 47119,
    "Molluscs": 47115,
    "Plants": 47126,
    "Fungi": 47170,
}
an = [set(a.split("/")) for a in t]
grp = np.array([next((g for g, i in G.items() if str(i) in a), "Other") for a in an])
M = torch.load(f"work/m_{name}.pt", weights_only=False)
net = Net(M["dim"], len(M["cols"]), M["cfg"]["h"])
net.load_state_dict(M["sd"])
net.eval()
R = np.random.default_rng(3)
hc = np.flatnonzero(p["hold"])
hs = np.zeros(len(p["hold"]), bool)
hs[hc] = 1
q = hs[o["pc"]]
pc, pt = (o["pc"][q], o["pt"][q])
n = np.bincount(pt, minlength=len(TX))
ntr = np.bincount(o["pt"][~q], minlength=len(TX))
idx = np.full(len(hs), -1)
idx[hc] = np.arange(len(hc))
with torch.no_grad():
    E = np.concatenate(
        [
            net.t(torch.from_numpy(np.asarray(X[p["cp"][hc[i : i + 65536]]], np.float32)[:, M["f"]])).numpy()
            for i in range(0, len(hc), 65536)
        ]
    )
xyz = cf(o["cells"])[:, :3]
Q = xyz[hc]
ot = np.argsort(o["pt"], kind="stable")
oc = np.r_[0, np.cumsum(np.bincount(o["pt"], minlength=len(TX)))]
hp = np.argsort(pt, kind="stable")
hoc = np.r_[0, np.cumsum(n)]
W = net.o.weight.detach().numpy()
b = net.o.bias.detach().numpy()
jobs = []
for g in list(G) + ["Other"]:
    c = np.flatnonzero((grp == g) & (n >= 10) & (ntr >= 20))
    jobs += [(g, s) for s in R.permutation(c)[:300]]


def f(a):
    g, s = a
    y = idx[pc[hp[hoc[s] : hoc[s + 1]]]]
    r = np.random.default_rng(int(s))
    bg = r.choice(len(hc), 20000, replace=False)
    bg = np.setdiff1d(bg, y)
    k = np.r_[y, bg]
    l = np.r_[np.ones(len(y), bool), np.zeros(len(bg), bool)]
    v = E[k] @ W[s] + b[s]
    c = o["pc"][ot[oc[s] : oc[s + 1]]]
    c = c[~hs[c]]
    d = 2 * 6371 * np.arcsin(np.minimum(cKDTree(xyz[c]).query(Q[k])[0] / 2, 1))
    m = np.r_[np.ones(len(y), bool), cKDTree(Q[y]).query(Q[bg])[0] * 6371 < 500]
    v2 = v - beta * np.log1p(d / 200)
    return dict(
        group=g,
        n=len(y),
        env=rank(l, v)[0],
        full=rank(l, v2)[0],
        nearest=rank(l, -d)[0],
        env500=rank(l[m], v[m])[0],
        full500=rank(l[m], v2[m])[0],
        nearest500=rank(l[m], -d[m])[0],
    )


r = pd.DataFrame(pmap(f, jobs))
r.to_csv("out/holdout.csv", index=False)
T = r.groupby("group", sort=False).agg(species=("n", "size"), **{c: (c, "mean") for c in r.columns[2:]})
T.loc["All"] = np.r_[len(r), r.iloc[:, 2:].mean()]
print(T.round(3).to_string())
