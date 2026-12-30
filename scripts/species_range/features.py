"""Attributes at the points. Arguments: clim:<layers>, terrain, coast, river_big, lake_big or fresh; then sp_ for the vegetation plots."""

import sys, time, numpy as np, rasterio
from scipy.ndimage import uniform_filter

k = sys.argv[1]
t = time.time()
PF = (sys.argv + [""])[2]
C = np.load(f"work/{PF}points.npz")["cells"]
r, c = (C // 43200, C % 43200)
lat = 90 - (r + 0.5) / 120
lon = -180 + (c + 0.5) / 120
xyz = lambda la, lo: np.c_[
    np.cos(np.radians(la)) * np.cos(np.radians(lo)),
    np.cos(np.radians(la)) * np.sin(np.radians(lo)),
    np.sin(np.radians(la)),
].astype(np.float32)
F = {}
if k.startswith("clim"):
    for v in k.split(":")[1].split(","):
        with rasterio.open(f"dl/chelsa/{v}.tif") as d:
            a = d.read(1)
            s, o, nd = (d.scales[0], d.offsets[0], d.nodata)
        q = a[np.clip(r - 720, 0, a.shape[0] - 1), c]
        x = (q * s + o).astype(np.float32)
        x[(q == 65535) | (r < 720)] = np.nan
        F[v] = x
        del a
        print(v, np.nanpercentile(x, [1, 50, 99]), np.isnan(x).mean(), time.time() - t, flush=True)
elif k == "terrain":
    with rasterio.open("dl/wc/wc2.1_30s_elev.tif") as d:
        a = d.read(1)
    q = a[r, c]
    F["elev"] = np.where(q == -32768, 0, q).astype(np.float32)
    F["rough"] = np.zeros(len(C), np.float32)
    for s in range(0, 21600, 1200):
        i = slice(*np.searchsorted(r, [s, s + 1200]))
        s0 = max(0, s - 5)
        b = a[s0 : s + 1205].astype(np.float32)
        b[b == -32768] = 0
        m = uniform_filter(b, 9)
        v = uniform_filter(b * b, 9) - m * m
        F["rough"][i] = np.sqrt(np.maximum(v, 0))[r[i] - s0, c[i]]
    del a
    from rasterio.warp import transform

    with rasterio.open("dl/chelsa/phh2o_soil.tif") as d:
        b = d.read(1)
        x = np.empty(len(C))
        y = np.empty(len(C))
        for i in range(0, len(C), 10**6):
            x[i : i + 10**6], y[i : i + 10**6] = transform(
                "EPSG:4326", d.crs, lon[i : i + 10**6], lat[i : i + 10**6]
            )
        rr = ((d.bounds.top - y) / 1000).astype(int)
        cc = ((x - d.bounds.left) / 1000).astype(int)
        ok = (rr >= 0) & (rr < b.shape[0]) & (cc >= 0) & (cc < b.shape[1])
        p = np.full(len(C), np.nan, np.float32)
        p[ok] = b[rr[ok], cc[ok]]
        p[p <= 0] = np.nan
        F["soil_ph"] = p / 10
else:
    from scipy.spatial import cKDTree

    ll = lambda a: (90 - (a // 43200 + 0.5) / 120, -180 + (a % 43200 + 0.5) / 120)
    R = np.load("work/rivers.npz")
    L = np.load("work/lakes.npz")
    src = {
        "coast": np.load("work/coast_xy.npy")[:, ::-1].T,
        "river_big": ll(R["cell"][R["big"]]),
        "lake_big": ll(L["cell"][L["big"]]),
        "fresh": ll(np.unique(np.r_[R["cell"], L["cell"]])),
    }[k]
    T = cKDTree(xyz(*src), balanced_tree=False, compact_nodes=False)
    print(k, "tree", T.n, time.time() - t, flush=True)
    dd, _ = T.query(xyz(lat, lon), workers=2, eps=0.02)
    km = (2 * 6371 * np.arcsin(np.minimum(dd / 2, 1))).astype(np.float32)
    F["d_" + k] = km
for n, x in F.items():
    np.save(f"work/{PF}f_{n}.npy", x)
    print(n, np.nanpercentile(x, [1, 25, 50, 75, 99]).round(2), "nan", np.isnan(x).mean())
print(k, "done", time.time() - t)
