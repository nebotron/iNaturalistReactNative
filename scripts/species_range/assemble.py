"""Transform, standardize and stack the attributes (work/X.npy, work/sp_X.npy, work/stats.json)."""

import numpy as np

N = [
    "bio1",
    "bio5",
    "bio6",
    "bio12",
    "bio15",
    "bio18",
    "bio19",
    "gst",
    "swe",
    "hurs_mean",
    "elev",
    "rough",
    "soil_ph",
    "d_coast",
    "d_river_big",
    "d_lake_big",
    "d_fresh",
] + [
    f"{a}_{k}"
    for a in ("lc", "lcw")
    for k in ("Tree", "Crops", "Bare", "BuiltUp", "PermanentWater", "SeasonalWater")
]
LOG = {"bio12", "bio18", "bio19", "swe", "rough", "d_coast", "d_river_big", "d_lake_big", "d_fresh"}


def build(p, stats=None):
    X = []
    m = {}
    for n in N:
        x = np.load(f"work/{p}f_{n}.npy").astype(np.float32)
        if n in LOG:
            x = np.log1p(np.maximum(x, 0) * (10 if n.startswith("d_") else 1))
        elif n[:3] == "lc_" or n[:3] == "lcw":
            x = np.sqrt(x)
        elif n == "elev":
            x = np.cbrt(x)
        if n in ("gst", "soil_ph"):
            X.append((n + "_na", np.isnan(x).astype(np.float32)))
        if n == "swe":
            x = np.nan_to_num(x, nan=0)
        X.append((n, x))
    out = np.empty((len(X[0][1]), len(X)), np.float32)
    st = stats or {}
    for j, (n, x) in enumerate(X):
        if stats is None:
            st[n] = (float(np.nanmean(x)), float(np.nanstd(x)) + 1e-06)
        out[:, j] = np.clip(np.nan_to_num((x - st[n][0]) / st[n][1]), -6, 6)
    return (out, [n for n, _ in X], st)


if __name__ == "__main__":
    import json

    A, n, s = build("")
    np.save("work/X.npy", A.astype(np.float16))
    B, _, _ = build("sp_", s)
    np.save("work/sp_X.npy", B.astype(np.float16))
    json.dump(dict(names=n, stats=s), open("work/stats.json", "w"))
    print(A.shape, B.shape, n)
