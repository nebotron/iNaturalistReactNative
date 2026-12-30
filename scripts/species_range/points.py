"""Every location that needs attributes: record cells, hexagon sample points and a 0.1 degree land grid."""

import numpy as np, h3

land = np.unpackbits(np.load("work/land.npy"))
z = np.load("work/hex.npz")["iucn"]
cel = lambda la, lo: (
    np.clip(((90 - la) * 120).astype(np.int64), 0, 21599) * 43200
    + np.clip(((lo + 180) * 120).astype(np.int64), 0, 43199)
)
P = np.empty((len(z), 7, 2), np.float32)
for i, h in enumerate(z):
    c = h3.cell_to_children(h3.int_to_str(int(h)), 6)
    a = [h3.cell_to_latlng(x) for x in c]
    P[i] = (a + a[:1] * 7)[:7]
hc = cel(P[..., 0].astype(float), P[..., 1].astype(float))
hl = land[hc].astype(bool)
gla = 90 - (np.arange(1800) + 0.5) / 10
glo = -180 + (np.arange(3600) + 0.5) / 10
G = cel(*[x.ravel() for x in np.meshgrid(gla, glo, indexing="ij")])
o = np.load("work/obs.npz")
cells = np.unique(np.concatenate([o["cells"], hc[hl], G[land[G] > 0]]))
print("hex land any", hl.any(1).sum(), "grid land", (land[G] > 0).sum(), "points", len(cells))
np.savez("work/points.npz", cells=cells)
np.savez("work/hexpts.npz", cell=hc, land=hl)
