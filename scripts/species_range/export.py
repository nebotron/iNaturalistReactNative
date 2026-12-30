"""Bundle the model, a 0.1 degree attribute grid and thinned records for predict.py."""

import sys, json, numpy as np, torch
from lib import Net

name, beta, q = (sys.argv[1], float(sys.argv[2]), float(sys.argv[3]))
torch.set_num_threads(4)
o = dict(np.load("work/obs.npz"))
p = dict(np.load("work/prep.npz"))
TX = o["taxa"]
X = np.load("work/X.npy", mmap_mode="r")
Pc = np.load("work/points.npz")["cells"]
land = np.unpackbits(np.load("work/land.npy"))
M = torch.load(f"work/m_{name}.pt", weights_only=False)
net = Net(M["dim"], len(M["cols"]), M["cfg"]["h"])
net.load_state_dict(M["sd"])
net.eval()
W = net.o.weight.detach().numpy()
b = net.o.bias.detach().numpy()
la = 90 - (np.arange(1800) + 0.5) / 10
lo = -180 + (np.arange(3600) + 0.5) / 10
r = ((90 - la) * 120).astype(int)
c = ((lo + 180) * 120).astype(int)
G = (r[:, None] * 43200 + c[None]).ravel()
g = np.flatnonzero(land[G])
gx = np.asarray(X[np.searchsorted(Pc, G[g])], np.float32)[:, M["f"]]
keep = ~p["hold"][o["pc"]]
pc, pt = (o["pc"][keep], o["pt"][keep])
R = np.random.default_rng(1)
od = R.permutation(len(pc))
od = od[np.argsort(pt[od], kind="stable")]
off = np.r_[0, np.cumsum(np.bincount(pt, minlength=len(TX)))]
sel = np.concatenate([od[off[s] : min(off[s] + 300, off[s + 1])] for s in range(len(TX))])
sp = pt[sel]
u, inv = np.unique(pc[sel], return_inverse=True)
with torch.no_grad():
    E = np.concatenate(
        [
            net.t(torch.from_numpy(np.asarray(X[p["cp"][u[i : i + 65536]]], np.float32)[:, M["f"]])).numpy()
            for i in range(0, len(u), 65536)
        ]
    ).astype(np.float32)
v = (
    np.concatenate(
        [
            np.einsum("ij,ij->i", E[inv[i : i + 10**6]], W[sp[i : i + 10**6]])
            for i in range(0, len(sel), 10**6)
        ]
    )
    + b[sp]
)
o2 = np.r_[0, np.cumsum(np.bincount(sp, minlength=len(TX)))]
th = np.array(
    [np.percentile(v[o2[s] : o2[s + 1]], q) if o2[s + 1] > o2[s] else np.nan for s in range(len(TX))],
    np.float32,
)
qc = ((90 - p["lat"]) * 4).astype(np.int64) * 1440 + ((p["lon"] + 180) * 4).astype(np.int64)
k = np.unique(o["pt"].astype(np.int64) * 1036800 + qc[o["pc"]])
rs = k // 1036800
rq = (k % 1036800).astype(np.int32)
meta = {x["taxon_id"]: x for x in json.load(open("dl/sinr/data/train/geo_prior_train_meta.json"))}
N = json.load(open("work/stats.json"))
np.savez_compressed(
    "out/species_range_model.npz",
    taxa=TX,
    latin=np.array([meta[int(t)]["latin_name"] for t in TX]),
    common=np.array([meta[int(t)].get("common_name") or "" for t in TX]),
    threshold=th,
    beta=beta,
    W=W.astype(np.float16),
    b=b,
    grid=g.astype(np.int32),
    grid_x=np.round(gx * 21).clip(-127, 127).astype(np.int8),
    grid_scale=21.0,
    attributes=np.array([N["names"][i] for i in M["f"]]),
    rec_off=np.searchsorted(rs, np.arange(len(TX) + 1)),
    rec=rq,
    **{"t." + k2: v2.numpy() for k2, v2 in net.t.state_dict().items()},
)
print("species", len(TX), "grid", len(g), "records", len(k))
