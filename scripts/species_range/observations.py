"""iNaturalist records -> one row per species and 30-arcsecond cell (work/obs.npz)."""

import numpy as np, pandas as pd, pyarrow.csv as pc, time

t = time.time()
T = pc.read_csv(
    "dl/sinr/data/train/geo_prior_train.csv",
    convert_options=pc.ConvertOptions(
        include_columns=["latitude", "longitude", "positional_accuracy", "taxon_id"],
        column_types={
            "latitude": "float64",
            "longitude": "float64",
            "positional_accuracy": "float32",
            "taxon_id": "int32",
        },
    ),
)
d = T.to_pandas(self_destruct=True)
del T
print(len(d), d.taxon_id.nunique(), time.time() - t)
print(
    d.positional_accuracy.describe(percentiles=[0.5, 0.75, 0.9, 0.95, 0.99]),
    d.positional_accuracy.isna().mean(),
)
d = d[d.latitude.notna() & d.longitude.notna()]
prec = d.positional_accuracy.fillna(0).values <= 5000
tx, ti = np.unique(d.taxon_id.values, return_inverse=True)
n = np.bincount(ti[prec], minlength=len(tx))
keep = prec | (n[ti] < 50)
d = d[keep]
ti = ti[keep]
r = np.clip(((90 - d.latitude.values) * 120).astype(np.int64), 0, 21599)
c = np.clip(((d.longitude.values + 180) * 120).astype(np.int64), 0, 43199)
cell = r * 43200 + c
key = np.unique(cell * 50000 + ti)
sc = key // 50000
st = (key % 50000).astype(np.int32)
cells, ci = np.unique(sc, return_inverse=True)
effort = np.bincount(np.searchsorted(cells, cell), minlength=len(cells))
print("kept", len(d), "pairs", len(key), "cells", len(cells), "taxa", len(tx), time.time() - t)
np.savez("work/obs.npz", taxa=tx, cells=cells, pc=ci.astype(np.int32), pt=st, effort=effort)
print(pd.Series(np.bincount(st)).describe(percentiles=[0.05, 0.25, 0.5, 0.75, 0.95]))
