"""sPlotOpen vegetation plots, as packaged by the SAGE benchmark -> work/splot.npz, work/sp_points.npz."""

import json

import h5py
import hdf5plugin  # noqa: F401  registers the compression filter
import numpy as np
import pandas as pd

with h5py.File("dl/sage/targets__eval_targets.h5") as h:
    ind, ptr = h["csr/indices"][:], h["csr/indptr"][:]
meta = json.load(open("dl/sinr/data/train/geo_prior_train_meta.json"))
taxon = {x["latin_name"]: x["taxon_id"] for x in meta}
names = pd.read_csv("dl/sage/names.csv")["Species Name"]
plots = pd.read_csv("dl/sage/plots.csv").groupby("cell_row")[["Latitude", "Longitude"]].mean()
plots = plots.reindex(range(len(ptr) - 1))
lat, lon = plots.Latitude.values, plots.Longitude.values
cell = ((90 - lat) * 120).astype(np.int64) * 43200 + ((lon + 180) * 120).astype(np.int64)
cells, inv = np.unique(cell, return_inverse=True)
np.savez("work/sp_points.npz", cells=cells)
np.savez(
    "work/splot.npz",
    inv=inv,
    lat=lat,
    lon=lon,
    ind=ind,
    ptr=ptr,
    taxa=np.array([taxon.get(s, -1) for s in names]),
    val=np.load("dl/sage/val_indices.npy"),
    test=np.load("dl/sage/test_indices.npy"),
)
