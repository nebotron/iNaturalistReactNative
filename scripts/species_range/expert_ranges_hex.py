"""Hexagon ids for the IUCN and eBird sets, and eBird Status & Trends labels (work/hex.npz, work/snt.npz)."""

import numpy as np, h3, time

t = time.time()
z = np.load("work/iucn.npz")
L = z["locs"]
s = np.load("dl/sinr/data/eval/snt/snt_res_5.npy", allow_pickle=True).item()
SL = s["obs_locs"]
hx = np.array([h3.str_to_int(h3.latlng_to_cell(la, lo, 5)) for lo, la in L], np.uint64)
sx = np.array([h3.str_to_int(h3.latlng_to_cell(la, lo, 5)) for lo, la in SL], np.uint64)
print(len(np.unique(hx)), len(hx), "snt in iucn cells", np.isin(sx, hx).mean(), time.time() - t)
np.savez("work/hex.npz", iucn=hx, snt=sx)
off = np.r_[0, np.cumsum([len(x) for x in s["loc_indices_per_species"]])]
np.savez(
    "work/snt.npz",
    taxa=s["taxa"],
    off=off,
    idx=np.concatenate([np.asarray(x, np.int32) for x in s["loc_indices_per_species"]]),
    lab=np.concatenate([np.asarray(x, np.int8) for x in s["labels_per_species"]]),
)
order = np.argsort(hx)
print("same order", (hx[order][np.minimum(np.searchsorted(hx[order], sx), len(hx) - 1)] == sx).mean())
