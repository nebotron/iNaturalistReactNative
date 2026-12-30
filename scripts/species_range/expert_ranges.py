"""IUCN range maps -> work/iucn.npz."""

import json, numpy as np

j = json.load(open("dl/sinr/data/eval/iucn/iucn_res_5.json"))
for k, v in j.items():
    print(k, type(v), len(v), v if k == "meta_data" else "")
l = np.array(j["locs"]) if "locs" in j else None
print(None if l is None else (l.shape, l[:3], l.min(0), l.max(0)))
tp = j["taxa_presence"]
n = np.array([len(v) for v in tp.values()])
print("iucn sizes", np.percentile(n, [0, 5, 25, 50, 75, 95, 100]))
np.savez(
    "work/iucn.npz",
    locs=l,
    taxa=np.array(list(map(int, tp))),
    off=np.r_[0, n.cumsum()],
    idx=np.concatenate([np.array(v, np.int32) for v in tp.values()]),
)
s = np.load("dl/sinr/data/eval/snt/snt_res_5.npy", allow_pickle=True).item()
print(
    s["obs_locs"][:3],
    s["obs_locs"].min(0),
    s["obs_locs"].max(0),
    s["labels_per_species"][0][:20],
    [len(x) for x in s["loc_indices_per_species"][:5]],
    [float(np.mean(x)) for x in s["labels_per_species"][:5]],
)
