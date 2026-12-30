"""Rasterize land, rivers and lakes to 30 arcseconds. Argument: coast, rivers or lakes."""

import sys, time, numpy as np, pyogrio, shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin

k = sys.argv[1]
T = from_origin(-180, 90, 1 / 120, 1 / 120)
S = (21600, 43200)
t = time.time()


def cells(geoms, touch):
    m = np.zeros(S, np.uint8)
    rasterize(((g, 1) for g in geoms if g is not None), out=m, transform=T, all_touched=touch)
    return m


if k == "coast":
    g = (
        pyogrio.read_dataframe("dl/ne/ne_10m_land.shp", columns=[]).geometry.values
        if False
        else shapely.from_wkb(pyogrio.raw.read("dl/ne/ne_10m_land.shp", columns=[])[2])
    )
    m = cells(g, False)
    np.save("work/land.npy", np.packbits(m))
    b = shapely.segmentize(shapely.boundary(g), 1 / 120)
    xy = shapely.get_coordinates(b)
    xy = xy[(np.abs(xy[:, 0]) < 179.999) & (xy[:, 1] > -89.9)]
    np.save("work/coast_xy.npy", xy.astype(np.float32))
    print("coast", len(xy), m.mean())
else:
    f, n, fld = (
        ("dl/rivers/HydroRIVERS_v10_shp/HydroRIVERS_v10.shp", 8477883, "DIS_AV_CMS")
        if k == "rivers"
        else ("dl/lakes/HydroLAKES_polys_v10_shp/HydroLAKES_polys_v10.shp", 1427688, "Lake_area")
    )
    lo, hi = (1, 100) if k == "rivers" else (0.1, 10)
    out = [[], []]
    step = n // (12 if k == "rivers" else 8) + 1
    m = np.zeros(S, np.uint8)
    for s in range(0, n, step):
        r = pyogrio.raw.read(f, columns=[fld], skip_features=s, max_features=step)
        v = r[3][0]
        g = shapely.from_wkb(r[2][v >= lo])
        v = v[v >= lo]
        for q, val in ((v < hi, 1), (v >= hi, 2)):
            if q.any():
                rasterize(((x, val) for x in g[q]), out=m, transform=T, all_touched=k == "rivers" or val == 1)
        print(k, s, time.time() - t, flush=True)
    a = np.flatnonzero(m)
    np.savez(f"work/{k}.npz", cell=a.astype(np.int32), big=m.ravel()[a] == 2)
    print(k, len(a), (m == 2).sum())
print(k, "done", time.time() - t)
