"""Write the app's expected-species file: export_counts.py species_range_model.npz taxa.csv.gz species_counts.bin

For a place with few records, how many species of a taxon a handful of visits would add. That is the sum over the
taxon's species of the chance each turns up, given its model score there. The chances were fitted to what people
found from 2023 on at 2,313 little-recorded pieces of US public land (see "Hotspots" in README.md). taxa.csv.gz is
from the iNaturalist open data (https://github.com/inaturalist/inaturalist-open-data).

A layer per taxon would be large, so the file holds RANK numbers per 0.25 degree cell and RANK weights per taxon;
their products add up to the count. Little-endian:
  "SCNT", uint32 taxa, rank, rows, columns, 100 x top latitude
  taxa x (uint32 id, rank x float32 weight), sorted by id
  rows x uint32: cells stored before each row
  rows x columns / 8 bytes: which cells are stored, lowest bit first
  cells x rank x int8
"""

import multiprocessing as mp
import sys
import tempfile

import numpy as np
import pandas as pd
from predict import Model, xyz
from scipy.spatial import cKDTree

RANK, MIN_SPECIES, DEG, NORTH, SOUTH = 48, 150, 0.25, 84, -60
COLS, ROWS = int(360 / DEG), int((NORTH - SOUTH) / DEG)
# Logistic regression on the score's margin over the species' threshold, distance to its nearest record, and group
MARGIN, MARGIN2, DISTANCE, BASE = 0.5568, -0.0468, -5.4098, -4.2204
GROUPS = [
    (3, -0.473),
    (40151, -0.082),
    (26036, 0.54),
    (20978, 0.084),
    (47178, -0.337),
    (47119, -0.758),
    (47158, -0.849),
    (47115, -0.204),
    (47126, 0.168),
    (47170, -1.475),
    (48222, -0.065),
    (47686, -0.32),
    (1, -0.371),
    (0, -0.08),
]


def lineage(path, ids):
    """Every species' ancestors, itself excluded."""
    t = pd.read_csv(path, sep="\t", usecols=["taxon_id", "ancestry"], dtype={"ancestry": str})
    a = t.set_index("taxon_id").ancestry.reindex(ids)
    return [[int(x) for x in str(s).split("/") if x.isdigit() and x != "48460"] for s in a]


def layer(k):
    total = np.zeros(len(cells), np.float32)
    for s in np.flatnonzero(leaf == k):
        env = trunk @ m.d["W"][s].astype(np.float32) + m.d["b"][s] - m.d["threshold"][s]
        near = np.flatnonzero(env > -3)
        if not len(near):
            continue
        r = m.d["rec"][m.d["rec_off"][s] : m.d["rec_off"][s + 1]]
        records = cKDTree(xyz(90 - (r // 1440 + 0.5) / 4, -180 + (r % 1440 + 0.5) / 4))
        d, _ = records.query(points[near], distance_upper_bound=0.4)
        ok = np.isfinite(d)
        far = np.log1p(6371 * 2 * np.arcsin(d[ok] / 2) / 200)
        margin = env[near[ok]] - m.d["beta"] * far
        ok, far, margin = near[ok][margin > -3], far[margin > -3], margin[margin > -3].clip(max=8)
        total[ok] += 1 / (
            1 + np.exp(-(BASE + group[s] + MARGIN * margin + MARGIN2 * margin**2 + DISTANCE * far))
        )
    layers[k] = total


if __name__ == "__main__":
    m = Model(sys.argv[1])
    up = lineage(sys.argv[2], m.d["taxa"])
    group = np.array([next((v for g, v in GROUPS if g in set(a)), GROUPS[-1][1]) for a in up])
    count = pd.Series([x for a in up for x in a]).value_counts()
    taxa = np.sort(count[count >= MIN_SPECIES].index.values)
    # Every species belongs to its narrowest listed taxon, or to none (the last layer)
    at = {t: i for i, t in enumerate(taxa)}
    leaf = np.array([next((at[x] for x in reversed(a) if x in at), len(taxa)) for a in up])
    leaf[~np.isfinite(m.d["threshold"])] = -1
    row, col = ((NORTH - m.grid_lat) / DEG).astype(int), ((m.grid_lon + 180) / DEG).astype(int)
    use = np.flatnonzero((row >= 0) & (row < ROWS))
    cells, inverse = np.unique(row[use] * COLS + col[use], return_inverse=True)
    trunk = np.zeros((len(cells), 256), np.float32)
    for j in np.array_split(np.arange(len(use)), 20):
        np.add.at(trunk, inverse[j], m.trunk(m.attributes(use[j])))
    trunk /= np.bincount(inverse)[:, None]
    points = xyz(NORTH - (cells // COLS + 0.5) * DEG, -180 + (cells % COLS + 0.5) * DEG)
    print(len(taxa), "taxa,", len(cells), "cells", flush=True)
    with tempfile.TemporaryDirectory(dir=".") as tmp:
        layers = np.memmap(tmp + "/layers", np.float32, "w+", shape=(len(taxa) + 1, len(cells)))
        with mp.get_context("fork").Pool(4) as pool:
            order = np.argsort(-np.bincount(leaf[leaf >= 0], minlength=len(taxa) + 1))
            for _ in pool.imap_unordered(layer, order):
                pass
        part = np.array(layers)
        del layers
    belongs = np.zeros(
        (len(taxa) + 1, len(taxa) + 1), np.float32
    )  # taxon x narrowest taxon; taxon 0 is everything
    for a, k in zip(up, leaf):
        if k >= 0:
            belongs[0, k] = 1
            belongs[[at[x] + 1 for x in a if x in at], k] = 1
    full = belongs @ part
    ids = np.r_[0, taxa]
    # Each taxon's layer counts equally, whatever its size
    size = np.sqrt((full**2).mean(1)) + 1e-9
    z = full / size[:, None]
    _, v = np.linalg.eigh((z @ z.T).astype(np.float64))
    v = v[:, ::-1][:, :RANK].astype(np.float32)
    x = v.T @ z
    scale = np.abs(x).max(1) / 127
    q = np.round(x / scale[:, None]).astype(np.int8)
    weight = (v * size[:, None] * scale).astype("<f4")
    back = np.maximum(weight @ q.astype(np.float32), 0)
    err = np.abs(back - full).mean(1) / full.mean(1)
    print(
        "error as a share of the count: median",
        np.median(err).round(3),
        "worst tenth",
        np.quantile(err, 0.9).round(3),
    )
    for t in (0, 3, 47126, 47158, 26036, 47170):
        print(t, "mean", full[ids == t].mean().round(2), "error", err[ids == t].round(3))
    # Shore cells the grid has no land in take their nearest neighbour's numbers, so a beach has a count too
    have = np.zeros((ROWS + 2, COLS), np.int64) - 1
    have.reshape(-1)[cells + COLS] = np.arange(len(cells))
    fill = have.copy()
    for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
        near = np.roll(have, (dy, dx), (0, 1))
        fill = np.where((fill < 0) & (near >= 0), near, fill)
    fill = fill[1:-1]
    stored = fill >= 0
    table = np.zeros(len(ids), [("id", "<u4"), ("w", "<f4", RANK)])
    table["id"], table["w"] = ids, weight
    with open(sys.argv[3], "wb") as f:
        f.write(b"SCNT" + np.array([len(ids), RANK, ROWS, COLS, NORTH * 100], "<u4").tobytes())
        f.write(table.tobytes())
        f.write(np.r_[0, np.cumsum(stored.sum(1))[:-1]].astype("<u4").tobytes())
        f.write(np.packbits(stored, axis=1, bitorder="little").tobytes())
        f.write(q.T[fill[stored]].tobytes())
        print(f.tell() / 1e6, "MB")
    np.savez_compressed("counts_check.npz", ids=ids, cells=cells, full=full[:, ::50])
