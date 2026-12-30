"""Network, coordinate features, ranking scores and a fork-based parallel map."""

import numpy as np, torch, torch.nn as nn


def cf(cells):
    la = np.radians(90 - (cells // 43200 + 0.5) / 120)
    lo = np.radians(-180 + (cells % 43200 + 0.5) / 120)
    return np.c_[
        np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la), np.sin(2 * la), np.sin(lo), np.cos(lo)
    ].astype(np.float32)


class Res(nn.Module):
    def __init__(s, h):
        super().__init__()
        s.a = nn.Linear(h, h)
        s.b = nn.Linear(h, h)
        s.d = nn.Dropout(0.3)

    def forward(s, x):
        return x + torch.relu(s.b(s.d(torch.relu(s.a(x)))))


class Net(nn.Module):
    def __init__(s, i, S, h=256, n=4):
        super().__init__()
        s.t = nn.Sequential(nn.Linear(i, h), nn.ReLU(), *[Res(h) for _ in range(n)])
        s.o = nn.Linear(h, S)

    def forward(s, x):
        return s.o(s.t(x))


def rank(y, s):
    """AUC (ties averaged) and average precision"""
    n1 = int(y.sum())
    n0 = len(y) - n1
    if n1 < 5 or n0 < 5:
        return (np.nan, np.nan)
    s = s.astype(np.float32)
    o = np.argsort(-s)
    ys = y[o].astype(np.float64)
    ss = s[o]
    e = np.r_[np.flatnonzero(np.diff(ss)), len(s) - 1]
    tp = np.cumsum(ys)[e]
    n = e + 1
    fp = n - tp
    ap = (np.diff(np.r_[0, tp]) * tp / n).sum() / n1
    auc = np.trapezoid(np.r_[0, tp], np.r_[0, fp]) / n1 / n0
    return (auc, ap)


import multiprocessing as mp

_f = None
_x = None


def _call(i):
    return _f(_x[i])


def pmap(f, xs, w=4):
    """fork-based map: children inherit f and its data, only results are pickled"""
    global _f, _x
    _f, _x = (f, list(xs))
    with mp.get_context("fork").Pool(w) as p:
        return p.map(_call, range(len(_x)), chunksize=16)
