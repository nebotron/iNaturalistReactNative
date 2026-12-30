"""Pre-drawn range overlays: one Web Mercator PNG per species, back to back in one file, for pack_ranges.js.

Usage: export_app.py species_range_model.npz species_range_pngs.bin [--species N]

A 0.5 degree pixel is shaded where the average score of its 0.1 degree land cells, minus the distance term,
passes the species' threshold. Layout, little-endian:
  "SRNG", uint32 species count n, width and height of the full image, 100 x the latitude of its top edge
  n rows of 5 uint32 sorted by taxon id: taxon id, file offset, byte length, left | top << 16, width | height << 16
  the PNGs (1 bit per pixel, transparent or shaded)
"""

import argparse
import multiprocessing as mp
import struct
import time
import zlib

import numpy as np
from predict import Model, xyz

CELL = 0.5  # degrees. 0.3 and 0.4 were no more accurate on expert ranges
W = round(360 / CELL)  # pixels around the world
# Rows are square in Web Mercator; row 0 starts at the northernmost latitude
TOP = 83.75
BOTTOM = -60.0
COLOR = bytes((106, 76, 226))
ALPHA = 90


def merc(lat):
    return np.log(np.tan(np.pi / 4 + np.radians(lat) / 2))


H = int(np.ceil((merc(TOP) - merc(BOTTOM)) / (2 * np.pi) * W))


def row_lat(row):
    """Latitude of a pixel edge."""
    return np.degrees(2 * np.arctan(np.exp(merc(TOP) - row * 2 * np.pi / W)) - np.pi / 2)


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


HEAD = b"\x89PNG\r\n\x1a\n"
PALETTE = chunk(b"PLTE", b"\0\0\0" + COLOR) + chunk(b"tRNS", bytes((0, ALPHA)))


def png(mask):
    rows = np.packbits(mask, axis=1)
    up = rows.copy()
    up[1:] = rows[1:] - rows[:-1]
    best = min(
        (zlib.compress(np.c_[np.full(len(r), f, np.uint8), r].tobytes(), 9) for f, r in ((0, rows), (2, up))),
        key=len,
    )
    size = struct.pack(">IIBBBBB", mask.shape[1], mask.shape[0], 1, 3, 0, 0, 0)
    return HEAD + chunk(b"IHDR", size) + PALETTE + chunk(b"IDAT", best) + chunk(b"IEND", b"")


def setup(path):
    global D, E, P, ROW_OF, COLS, LAND, BETA
    m = Model(path)
    D, BETA = m.d, float(m.d["beta"])
    key = (np.floor((90 - m.grid_lat) / CELL) * W + np.floor((m.grid_lon + 180) / CELL)).astype(np.int64)
    LAND, inv, n = np.unique(key, return_inverse=True, return_counts=True)
    E = np.zeros((len(LAND), 256), np.float32)
    # The score is linear in the trunk's output, so its average gives the average score
    for i in np.array_split(np.arange(len(key)), 40):
        x = m.trunk(m.attributes(i))
        o = np.argsort(inv[i], kind="stable")
        u, s = np.unique(inv[i][o], return_index=True)
        E[u] += np.add.reduceat(x[o], s)
    E /= n[:, None]
    P = xyz(90 - (LAND // W + 0.5) * CELL, -180 + (LAND % W + 0.5) * CELL)
    mid = row_lat(np.arange(H) + 0.5)
    ROW_OF = np.floor((90 - mid) / CELL).astype(int)  # the grid row each image row shows


def in_range(s, env):
    """Indexes into LAND where a species may occur, from its attribute scores."""
    k = np.flatnonzero(env > 0)
    if not len(k):
        return k
    c = D["rec"][D["rec_off"][s] : D["rec_off"][s + 1]]
    rec = xyz(90 - (c // 1440 + 0.5) / 4, -180 + (c % 1440 + 0.5) / 4)
    dot = np.concatenate([(P[i] @ rec.T).max(1) for i in np.array_split(k, len(k) * len(rec) // 10**7 + 1)])
    km = 6371 * np.arccos(np.clip(dot, -1, 1))
    return k[env[k] - BETA * np.log1p(km / 200) > 0]


def draw(cells):
    g = np.zeros((W // 2, W), bool)
    g.ravel()[LAND[cells]] = True
    image = g[ROW_OF]
    rows, cols = np.flatnonzero(image.any(1)), np.flatnonzero(image.any(0))
    if not len(rows):
        return None  # only south of the map
    top, left = rows[0], cols[0]
    crop = image[top : rows[-1] + 1, left : cols[-1] + 1]
    return left, top, crop.shape[1], crop.shape[0], png(crop)


def batch(ids):
    env = E @ D["W"][ids].astype(np.float32).T + (D["b"][ids] - D["threshold"][ids])
    out = []
    for j, s in enumerate(ids):
        cells = in_range(s, env[:, j])
        drawn = draw(cells) if len(cells) else None
        if drawn:
            out.append((int(D["taxa"][s]), *map(int, drawn[:4]), drawn[4]))
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("model")
    p.add_argument("out")
    p.add_argument("--species", type=int, help="a random sample of this many, to check the size")
    args = p.parse_args()
    t = time.time()
    setup(args.model)
    ids = np.flatnonzero(np.isfinite(D["threshold"]))
    if args.species:
        ids = np.random.default_rng(0).choice(ids, args.species, replace=False)
    print("land pixels", len(LAND), "image", W, H, round(time.time() - t), "s", flush=True)
    with mp.get_context("fork").Pool(4) as pool:
        rows = sorted(
            r for b in pool.imap_unordered(batch, np.array_split(ids, len(ids) // 64 + 1)) for r in b
        )
    offset = 20 + 20 * len(rows)
    index, blobs = [], []
    for taxon, left, top, w, h, data in rows:
        index.append(struct.pack("<5I", taxon, offset, len(data), left | top << 16, w | h << 16))
        blobs.append(data)
        offset += len(data)
    with open(args.out, "wb") as f:
        f.write(b"SRNG" + struct.pack("<4I", len(rows), W, H, round(TOP * 100)) + b"".join(index + blobs))
    print(f"{len(rows)} of {len(ids)} species, {offset / 1e6:.1f} MB, {time.time() - t:.0f} s")


if __name__ == "__main__":
    main()
