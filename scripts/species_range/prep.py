"""Held-out 2 degree blocks, records per hexagon and index maps (work/prep.npz)."""

import numpy as np, h3

o = np.load("work/obs.npz")
C = o["cells"]
P = np.load("work/points.npz")["cells"]
la = 90 - (C // 43200 + 0.5) / 120
lo = -180 + (C % 43200 + 0.5) / 120
rng = np.random.default_rng(0)
blk = ((la + 90) // 2).astype(int) * 180 + ((lo + 180) // 2).astype(int)
ub = np.unique(blk)
hold = np.isin(blk, rng.choice(ub, int(0.08 * len(ub)), replace=False))
z = np.load("work/hexpts.npz")
H = np.load("work/hex.npz")
hl = z["land"].any(1)
hid = np.flatnonzero(hl)
hx = H["iucn"][hid]
od = np.argsort(hx)
h = np.array([h3.str_to_int(h3.latlng_to_cell(a, b, 5)) for a, b in zip(la, lo)], np.uint64)
j = np.minimum(np.searchsorted(hx[od], h), len(hx) - 1)
ok = hx[od][j] == h
eff = np.bincount(od[j[ok]], weights=o["effort"][ok], minlength=len(hx))
pi = np.where(z["land"][hid], np.searchsorted(P, z["cell"][hid]), -1)
snt = H["snt"]
j = np.minimum(np.searchsorted(hx[od], snt), len(hx) - 1)
s2h = np.where(hx[od][j] == snt, od[j], -1)
loc = np.load("work/iucn.npz")["locs"][hid]
inv = np.full(len(hl), -1)
inv[hid] = np.arange(len(hid))
np.savez(
    "work/prep.npz",
    cp=np.searchsorted(P, C),
    hold=hold,
    hexpt=pi,
    effort=eff,
    s2h=s2h,
    hexlon=loc[:, 0],
    hexlat=loc[:, 1],
    full2hex=inv,
    lat=la,
    lon=lo,
)
print(
    "hold cells",
    hold.mean(),
    "hexes",
    len(hid),
    "no-iNat hexes",
    (eff == 0).mean(),
    "snt mapped",
    (s2h >= 0).mean(),
)
