"""Train a model. --loss tg takes absences only from places people recorded; --alpha thins heavily visited regions."""

import time, json, numpy as np, torch
from lib import Net, cf
import argparse

a = argparse.ArgumentParser()
a.add_argument("name")
a.add_argument("--loss", default="uni")
a.add_argument("--inp", default="env")
a.add_argument("--alpha", type=float, default=0)
a.add_argument("--steps", type=int, default=4000)
a.add_argument("--full", action="store_true")
a.add_argument("--h", type=int, default=256)
a.add_argument("--bs", type=int, default=2048)
a.add_argument("--th", type=int, default=2)
a.add_argument("--drop", default="")
a.add_argument("--cols", default="work/devcols.npy")
a.add_argument("--secs", type=float, default=1000000000.0)
A = a.parse_args()
torch.set_num_threads(A.th)
torch.manual_seed(0)
rng = np.random.default_rng(1)
o = dict(np.load("work/obs.npz"))
p = dict(np.load("work/prep.npz"))
X = np.load("work/X.npy", mmap_mode="r")
names = json.load(open("work/stats.json"))["names"]
Pc = np.load("work/points.npz")["cells"]
pc, pt = (o["pc"], o["pt"])
S = len(o["taxa"])
if A.full:
    cols = np.arange(S)
else:
    cols = np.load(A.cols)
m = np.full(S, -1)
m[cols] = np.arange(len(cols))
q = ~p["hold"][pc]
r = rng.permutation(len(pc))
r = r[q[r]]
od = np.argsort(pt[r], kind="stable")
r = r[od]
st = np.r_[0, np.flatnonzero(np.diff(pt[r])) + 1]
k = np.arange(len(r)) - np.repeat(st, np.diff(np.r_[st, len(r)]))
r = r[k < 1000]
qq = m[pt[r]] >= 0
pr, ps = (pc[r][qq], m[pt[r]][qq])
allvis = np.unique(pc[q])
od = np.argsort(pr, kind="stable")
pr, ps = (pr[od], ps[od])
uc, us, un = np.unique(pr, return_index=True, return_counts=True)
f = [i for i, n in enumerate(names) if not any((d and d in n for d in A.drop.split(",")))]


def feats(pi):
    z = []
    if "env" in A.inp:
        z.append(np.asarray(X[pi], np.float32)[:, f])
    if "geo" in A.inp:
        z.append(cf(Pc[pi]))
    return torch.from_numpy(np.concatenate(z, 1))


def flat(cells, al):
    b = (p["lat"][cells] + 90).astype(int) * 360 + (p["lon"][cells] + 180).astype(int)
    _, i, n = np.unique(b, return_inverse=True, return_counts=True)
    w = n[i] ** (-al)
    return np.cumsum(w / w.sum())


P0 = flat(uc, A.alpha)
bgv = flat(allvis, 1.0 if A.loss == "vis" else 0.0)
gl = dict(np.load("work/hexpts.npz"))
hexpt = p["hexpt"][:, 0]
hexpt = hexpt[hexpt >= 0]
dim = feats(np.array([0, 1])).shape[1]
net = Net(dim, len(cols), A.h)
L = 2048 * len(cols) / 47375
opt = torch.optim.AdamW(net.parameters(), 0.001, weight_decay=0.0001)
t = time.time()
B = A.bs
F = torch.nn.functional
tot = A.steps
print(A.name, "pairs", len(pr), "cells", len(uc), "dim", dim, "S", len(cols), flush=True)
i = 0
while i < tot:
    if time.time() - t > A.secs * 0.97 and False:
        break
    for g in opt.param_groups:
        g["lr"] = 0.001 * min(1, (i + 1) / 200) * (0.5 * (1 + np.cos(np.pi * i / tot)) + 0.02)
    j = np.minimum(np.searchsorted(P0, rng.random(B)), len(uc) - 1)
    n = un[j]
    row = np.repeat(np.arange(B), n)
    col = ps[np.repeat(us[j] - np.r_[0, np.cumsum(n)[:-1]], n) + np.arange(n.sum())]
    row, col = (torch.from_numpy(row), torch.from_numpy(col.astype(np.int64)))
    x = feats(p["cp"][uc[j]])
    if A.loss == "softmax":
        lo = net(x)
        w = torch.from_numpy(1 / n.astype(np.float32))[row]
        loss = -(F.log_softmax(lo, 1)[row, col] * w).sum() / B
    else:
        half = B // 2
        if A.loss == "uni":
            bg = hexpt[rng.integers(len(hexpt), size=half)]
        else:
            bg = p["cp"][allvis[np.minimum(np.searchsorted(bgv, rng.random(half)), len(allvis) - 1)]]
        lo = net(torch.cat([x, feats(bg)]) if half else x)
        a1 = lo[:B]
        neg = F.softplus(a1).sum() / B
        if half:
            neg = neg + F.softplus(lo[B:]).sum() / half
        v = a1[row, col]
        loss = (neg + (L * F.softplus(-v) - F.softplus(v)).sum() / B) / len(cols)
    opt.zero_grad(set_to_none=True)
    loss.backward()
    opt.step()
    i += 1
    if i in (20, 100) or i % 1000 == 0:
        print(A.name, i, round(float(loss.detach()), 4), round(time.time() - t), flush=True)
torch.save(dict(sd=net.state_dict(), cfg=vars(A), cols=cols, f=f, dim=dim), f"work/m_{A.name}.pt")
print(A.name, "saved", time.time() - t)
