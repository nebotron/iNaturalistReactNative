"""Score models against IUCN ranges, eBird Status & Trends and vegetation plots. dev species choose the method, test species report it."""

import time, json, numpy as np, torch, pandas as pd
from lib import Net, cf, pmap, rank
import argparse

a = argparse.ArgumentParser()
a.add_argument("names")
a.add_argument("--split", default="dev")
a.add_argument("--sub", type=float, default=0.15)
a.add_argument("--near", action="store_true")
a.add_argument("--beta", default="0")
a.add_argument("--pool", default="max")
a.add_argument("--out", default="")
a.add_argument("--only", default="")
A = a.parse_args()
torch.set_num_threads(4)
t = time.time()
R = np.random.default_rng(5)
o = dict(np.load("work/obs.npz"))
TX = o["taxa"]
p = dict(np.load("work/prep.npz"))
names = json.load(open("work/stats.json"))["names"]
Pc = np.load("work/points.npz")["cells"]
X = np.load("work/X.npy", mmap_mode="r")
want = lambda tid: tid.astype(np.int64) * 2654435761 % 2**32 // 2**16 % 2 == (0 if A.split == "dev" else 1)
nh = len(p["effort"])
hs = np.sort(R.choice(nh, int(nh * A.sub), replace=False)) if A.sub < 1 else np.arange(nh)
pos = np.full(nh, -1)
pos[hs] = np.arange(len(hs))
hp = p["hexpt"][hs]
eff = p["effort"][hs]
hxyz = cf(
    ((90 - p["hexlat"][hs]) * 120).astype(np.int64).clip(0, 21599) * 43200
    + ((p["hexlon"][hs] + 180) * 120).astype(np.int64).clip(0, 43199)
)[:, :3]
iu = dict(np.load("work/iucn.npz"))
sn = dict(np.load("work/snt.npz"))
sp = dict(np.load("work/splot.npz"))
tasks = []
dc = set(TX[np.load("work/devcols.npy")].tolist())


def add(kind, ids):
    for i, t0 in enumerate(ids):
        if t0 >= 0 and t0 in tset and (A.split != "dev" or t0 in dc) and want(np.array([t0]))[0]:
            tasks.append((kind, i, t0))


tset = set(TX.tolist())
add("IUCN", iu["taxa"])
add("S&T", sn["taxa"])
add("Plots", sp["taxa"])
spX = np.load("work/sp_X.npy")
spC = np.load("work/sp_points.npz")["cells"]
pl = np.c_[sp["lat"], sp["lon"]]
sxyz = cf(spC)[:, :3][sp["inv"]]
use = np.zeros(len(pl), bool)
use[sp["val"] if A.split == "dev" else sp["test"]] = 1
use = np.flatnonzero(use)
from scipy.sparse import csr_matrix

Yp = csr_matrix((np.ones(len(sp["ind"]), np.int8), sp["ind"], sp["ptr"]), shape=(len(pl), len(sp["taxa"])))[
    use
].tocsc()
sxyz = sxyz[use]
from scipy.spatial import cKDTree

ooff = np.argsort(o["pt"], kind="stable")
oc = np.r_[0, np.cumsum(np.bincount(o["pt"], minlength=len(TX)))]
occ = cf(o["cells"])[:, :3]
notheld = ~p["hold"]


def nearest(tid, Q):
    c = o["pc"][ooff[slice(*oc[(i := np.searchsorted(TX, tid)) : i + 2])]]
    c = c[notheld[c]]
    if len(c) == 0:
        return np.full(len(Q), 20000.0)
    return 2 * 6371 * np.arcsin(np.minimum(cKDTree(occ[c]).query(Q)[0] / 2, 1))


def lab(kind, i):
    if kind == "IUCN":
        h = p["full2hex"][iu["idx"][iu["off"][i] : iu["off"][i + 1]]]
        h = pos[h[h >= 0]]
        y = np.zeros(len(hs), bool)
        y[h[h >= 0]] = 1
        return (np.arange(len(hs)), y)
    if kind == "S&T":
        s = slice(*sn["off"][i : i + 2])
        h = p["s2h"][sn["idx"][s]]
        l = sn["lab"][s] > 0
        k = h >= 0
        q = pos[h[k]]
        l = l[k][q >= 0]
        return (q[q >= 0], l)
    return (np.arange(len(use)), np.asarray(Yp[:, i].todense()).ravel() > 0)


def met(score, kind, ix, y, near):
    r = dict()
    r["auc"], r["ap"] = rank(y, score)
    r["prev"] = y.mean()
    if kind != "Plots":
        e = eff[ix]
        for n, k in (("none", e == 0), ("low", (e > 0) & (e < 50)), ("high", e >= 50)):
            r["auc_" + n], r["ap_" + n] = rank(y[k], score[k]) if k.any() else (np.nan, np.nan)
    if near is not None:
        k = near < 500
        r["auc_500km"], r["ap_500km"] = rank(y[k], score[k]) if k.sum() > 10 else (np.nan, np.nan)
    return r


def loc500(kind, ix, y):
    Q = hxyz[ix] if kind != "Plots" else sxyz
    w = Q[y]
    if len(w) < 5:
        return None
    if len(w) > 3000:
        w = w[R.choice(len(w), 3000, replace=False)]
    return cKDTree(w).query(Q, distance_upper_bound=0.0785)[0] * 6371


import pickle, os

ck = f"work/cache_{A.split}_{A.sub}.pkl"
if os.path.exists(ck):
    tasks, L, N5, D = pickle.load(open(ck, "rb"))
else:
    L = [lab(k, i) for k, i, _ in tasks]
    ok = [y.sum() >= (10 if k == "Plots" else 5) for (k, _, _), (_, y) in zip(tasks, L)]
    tasks = [x for x, g in zip(tasks, ok) if g]
    L = [x for x, g in zip(L, ok) if g]
    print(
        "tasks",
        pd.Series([k for k, _, _ in tasks]).value_counts().to_dict(),
        round(time.time() - t),
        flush=True,
    )
    N5 = pmap(lambda q: loc500(q[0][0], *q[1]), list(zip(tasks, L)))
    print("near ready", round(time.time() - t), flush=True)
    D = pmap(
        lambda q: nearest(q[0][2], sxyz if q[0][0] == "Plots" else hxyz[q[1][0]]).astype(np.float32),
        list(zip(tasks, L)),
    )
    pickle.dump((tasks, L, N5, D), open(ck, "wb"))
    print("dist", round(time.time() - t), flush=True)
if A.only:
    keep = set(TX[np.load(A.only)].tolist())
    g = [int(x[2]) in keep for x in tasks]
    tasks, L, N5, D = [[x for x, y in zip(z, g) if y] for z in (tasks, L, N5, D)]
betas = [float(b) for b in A.beta.split(",")]
res = []


def rec(name, scorer):
    for (k, _, tid), r in zip(
        tasks, pmap(lambda j: met(scorer(j), tasks[j][0], *L[j], N5[j]), range(len(tasks)))
    ):
        res.append(dict(model=name, set=k, taxon=tid, **r))


if A.near:
    rec("nearest iNat record", lambda j: -D[j])
fl = hp.ravel()
u = np.unique(fl[fl >= 0])
hi = np.where(hp >= 0, np.searchsorted(u, hp), 0)
bad = hp < 0


def load(n):
    M = torch.load(f"work/m_{n}.pt", weights_only=False)
    c = M["cfg"]
    net = Net(M["dim"], len(M["cols"]), c["h"])
    net.load_state_dict(M["sd"])
    net.eval()

    def emb(Xr, cells):
        out = []
        for s in range(0, len(cells), 65536):
            z = []
            if "env" in c["inp"]:
                z.append(np.asarray(Xr[s : s + 65536], np.float32)[:, M["f"]])
            if "geo" in c["inp"]:
                z.append(cf(cells[s : s + 65536]))
            with torch.no_grad():
                out.append(net.t(torch.from_numpy(np.concatenate(z, 1))).numpy())
        return np.concatenate(out)

    return (
        emb(X[u], Pc[u]),
        emb(spX, spC)[sp["inv"]][use],
        net.o.weight.detach().numpy(),
        net.o.bias.detach().numpy(),
        {int(x): i for i, x in enumerate(TX[M["cols"]])},
    )


for grp in A.names.split(","):
    if not grp:
        continue
    Ms = [load(n) for n in grp.split("+")]

    def raw(j):
        k, i, tid = tasks[j]
        s = 0
        for E, Es, W, b, ix in Ms:
            w = ix[tid]
            if k == "Plots":
                v = Es @ W[w] + b[w]
            else:
                v = (E @ W[w] + b[w])[hi[L[j][0]]]
                v[bad[L[j][0]]] = -1000000000.0 if A.pool == "max" else np.nan
                v = v.max(1) if A.pool == "max" else np.nanmean(v, 1)
            s = s + v
        return s / len(Ms)

    for b in betas:
        rec(grp + (f" b={b}" if b else ""), lambda j: raw(j) - (b * np.log1p(D[j] / 200) if b else 0))
    print(grp, round(time.time() - t), flush=True)
r = pd.DataFrame(res)
if A.out:
    r.to_csv(A.out, index=False)
pd.set_option("display.width", 250)
print(r.drop(columns="taxon").groupby(["set", "model"], sort=False).mean().round(3).to_string())
