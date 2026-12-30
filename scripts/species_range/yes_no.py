"""Yes/no accuracy. The threshold is a percentile of the score at the species' own training records, chosen on dev species."""

import sys, pickle, numpy as np, pandas as pd, torch
from lib import Net, pmap

name, beta, sub = (sys.argv[1], float(sys.argv[2]), {"dev": sys.argv[3], "test": sys.argv[4]})
torch.set_num_threads(4)
o = dict(np.load("work/obs.npz"))
p = dict(np.load("work/prep.npz"))
TX = o["taxa"]
X = np.load("work/X.npy", mmap_mode="r")
M = torch.load(f"work/m_{name}.pt", weights_only=False)
net = Net(M["dim"], len(M["cols"]), M["cfg"]["h"])
net.load_state_dict(M["sd"])
net.eval()
W = net.o.weight.detach().numpy()
b = net.o.bias.detach().numpy()


def emb(i):
    with torch.no_grad():
        return np.concatenate(
            [
                net.t(torch.from_numpy(np.asarray(X[i[s : s + 65536]], np.float32)[:, M["f"]])).numpy()
                for s in range(0, len(i), 65536)
            ]
        )


ot = np.argsort(o["pt"], kind="stable")
oc = np.r_[0, np.cumsum(np.bincount(o["pt"], minlength=len(TX)))]
nh = len(p["effort"])
QS = [1, 2, 5, 10, 20, 30]


def run(split):
    s = float(sub[split])
    tasks, L, N5, D = pickle.load(open(f"work/cache_{split}_{s}.pkl", "rb"))
    k = [i for i, t in enumerate(tasks) if t[0] != "Plots"]
    hs = np.sort(np.random.default_rng(5).choice(nh, int(nh * s), replace=False))
    hp = p["hexpt"][hs]
    u = np.unique(hp[hp >= 0])
    hi = np.where(hp >= 0, np.searchsorted(u, hp), 0)
    E = emb(u)
    eff = p["effort"][hs]
    R = np.random.default_rng(1)
    tr = []
    for i in k:
        j = np.searchsorted(TX, tasks[i][2])
        c = o["pc"][ot[oc[j] : oc[j + 1]]]
        c = c[~p["hold"][c]]
        tr.append(R.permutation(c)[:300])
    fl = np.concatenate(tr)
    uu, inv = np.unique(fl, return_inverse=True)
    Et = emb(p["cp"][uu])
    of = np.r_[0, np.cumsum([len(x) for x in tr])]

    def f(a):
        z, i = a
        kind, _, tid = tasks[i]
        j = np.searchsorted(TX, tid)
        v0 = Et[inv[of[z] : of[z + 1]]] @ W[j] + b[j]
        if len(v0) == 0:
            return []
        ix, y = L[i]
        v = (E @ W[j] + b[j])[hi[ix]]
        v[hp[ix] < 0] = -1000000000.0
        v = v.max(1) - beta * np.log1p(D[i] / 200)
        out = []
        for q in QS:
            h = v >= np.percentile(v0, q)
            tp = (h & y).sum()
            fp = (h & ~y).sum()
            fn = (~h & y).sum()
            tn = (~h & ~y).sum()
            e = eff[ix] == 0
            out.append(
                dict(
                    set=kind,
                    q=q,
                    accuracy=(tp + tn) / len(y),
                    sensitivity=tp / max(tp + fn, 1),
                    specificity=tn / max(tn + fp, 1),
                    precision=tp / max(tp + fp, 1),
                    F1=2 * tp / max(2 * tp + fp + fn, 1),
                    sens_unsampled=(h & y & e).sum() / max((y & e).sum(), 1),
                )
            )
        return out

    return pd.DataFrame([x for l in pmap(f, list(enumerate(k))) for x in l])


for sp in ("dev", "test"):
    r = run(sp)
    r["balanced"] = (r.sensitivity + r.specificity) / 2
    T = r.groupby(["set", "q"], sort=False).mean().round(3)
    print(sp)
    print(T.to_string())
    r.to_csv(f"out/binary_{sp}.csv", index=False)
