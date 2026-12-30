"""Score the app's range images against IUCN and eBird ranges, for test species: check_app.py species_range_pngs.bin

Run in the data directory after evaluate.py, which caches the labels. Needs Pillow.
"""

import io
import pickle
import struct
import sys

import numpy as np
from PIL import Image

f = open(sys.argv[1], "rb").read()
n, W, H, north = struct.unpack("<4I", f[4:20])
index = {int(r[0]): r for r in np.frombuffer(f[20 : 20 + 20 * n], "<u4").reshape(n, 5)}
tasks, labels, _, _ = pickle.load(open("work/cache_test_0.1.pkl", "rb"))
p = dict(np.load("work/prep.npz"))
count = len(p["effort"])
# The hexagons evaluate.py sampled
hexes = np.sort(np.random.default_rng(5).choice(count, int(count * 0.1), replace=False))
lat, lon, effort = p["hexlat"][hexes], p["hexlon"][hexes], p["effort"][hexes]


def merc(x):
    return np.log(np.tan(np.pi / 4 + np.radians(x) / 2))


x = ((lon + 180) / 360 * W).astype(int) % W
y = np.floor((merc(north / 100) - merc(np.clip(lat, -85, 85))) / (2 * np.pi) * W).astype(int)
on_map = (y >= 0) & (y < H)
scores = {"IUCN": [], "S&T": []}
for (kind, _, taxon), (i, present) in zip(tasks, labels):
    if kind == "Plots" or taxon not in index:
        continue
    _, offset, length, corner, size = map(int, index[taxon])
    image = np.array(Image.open(io.BytesIO(f[offset : offset + length])).convert("RGBA"))[..., 3] > 0
    world = np.zeros((H, W), bool)
    top, left = corner >> 16, corner & 65535
    world[top : top + (size >> 16), left : left + (size & 65535)] = image
    shaded = (world[y.clip(0, H - 1), x] & on_map)[i]
    unsampled = present & (effort[i] == 0)
    scores[kind].append(
        (
            (shaded & present).sum() / present.sum(),
            (shaded & present).sum() / max(shaded.sum(), 1),
            (shaded & unsampled).sum() / max(unsampled.sum(), 1),
        )
    )
for kind, v in scores.items():
    print(kind, len(v), "species: found, right, found on unsampled land", np.mean(v, 0).round(3))
