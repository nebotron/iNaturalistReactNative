"""What land cover and terrain each species favors, from habitat_features.py's and habitat_terrain.py's output.

Usage: habitat_fit.py test [--species N]        # accuracy on places kept out of the fit
       habitat_fit.py export species_habitats.bin

A species' records are compared with places in the same 0.25 degree blocks where people recorded anything, ten for
each, so neither where people go nor which region it lives in is taken for a preference. The fit is a logistic
regression, its weights held toward 0. A place suits the species if it outscores FOUND_LESS of its own records.
The file leaves out species whose habitat doesn't tell their records from those places in the half of the world kept
out of the fit (AUC under WORTHWHILE), or that have too few records to check.

The file, little-endian: "SHB2", uint32 species count, 180 x 360 int16, the yearly mean temperature there would be at
sea level in tenths of a degree C, in 1 degree cells from 90 N, 180 W; then per species, sorted by taxon id, uint32
taxon id, int8 the species' usual yearly mean temperature in half degrees, and 29 int8, the weights (HabitatTile.h) in units of 1/STEP. The threshold is taken off the class weights, exactly
one of which counts at each place, so a place suits a species if its score is above 0.
"""

import argparse
import multiprocessing as mp
import os
import struct
import time

# One process per core already
os.environ["OPENBLAS_NUM_THREADS"] = "1"

import numpy as np  # noqa: E402
from scipy.ndimage import map_coordinates  # noqa: E402

OTHERS, RIDGE, FOUND_LESS, STEP = 10, 2.0, 0.2, 20
WORTHWHILE = 0.55
CLASSES, WEIGHTS = 11, 29
LAPSE = 0.0065


def fit(x, y, ridge):
    """Weights and intercept by Newton's method, with the intercept free."""
    z = np.c_[x, np.ones(len(x), np.float32)].astype(np.float64)
    w = np.zeros(z.shape[1])
    w[-1] = np.log(y.mean() / (1 - y.mean()))
    hold = np.r_[np.full(x.shape[1], ridge), 1e-6]
    for _ in range(12):
        p = 1 / (1 + np.exp(-np.clip(z @ w, -30, 30)))
        step = np.linalg.solve((z * (p * (1 - p))[:, None]).T @ z + np.diag(hold), z.T @ (y - p) - hold * w)
        w += step
        if np.abs(step).max() < 1e-3:
            break
    return w[:-1]


def auc(a, b):
    """The chance that one of a outscores one of b."""
    b = np.sort(b)
    return ((np.searchsorted(b, a) + np.searchsorted(b, a, "right")) / 2 / len(b)).mean()


def sample(s):
    """A species' records and the places they're compared with: land cover, ground, labels, 2 degree halves."""
    i = np.arange(START[s], START[s + 1])
    rng = np.random.default_rng(int(TAXA[s]))
    j = np.searchsorted(BLOCKS, BLOCK[i])
    n = BLOCK_START[j + 1] - BLOCK_START[j]
    pick = BLOCK_START[j][:, None] + (rng.random((len(i), OTHERS)) * n[:, None]).astype(int)
    k = np.r_[i, V + pick.ravel()]
    big = (LAT[k] // 2).astype(int) + (LON[k] // 2).astype(int)
    ground = np.c_[SEA_LEVEL[k] - LAPSE * GROUND[k, 0], GROUND[k, 1:]]
    return X[k].astype(np.float32) / 200, ground, np.r_[np.ones(len(i)), np.zeros(pick.size)], big % 2 == 0


def usual(ground, y):
    """The species' usual temperature, as the file stores it."""
    return np.round(np.median(ground[y == 1, 0]) * 2) / 2


def together(x, ground, warm):
    """All the features: habitatTerrainFeatures in HabitatTile.h, on top of the land cover's."""
    z = np.clip((ground[:, 0] - warm) / 5, -3, 3)
    slope, ridge = 3 * np.minimum(ground[:, 1], 1), np.clip(ground[:, 2] / 100, -3, 3)
    return np.c_[x, z, z * z, slope, ridge].astype(np.float32)


def rounded(x, y, w):
    """Weights as the file stores them, with the threshold taken off."""
    w = w.copy()
    w[:CLASSES] -= np.quantile(x[y == 1] @ w, FOUND_LESS)
    return np.clip(np.round(w * STEP), -127, 127).astype(np.int8)


def test(s):
    cover, ground, y, half = sample(s)
    out = []
    for h in (half, ~half):
        if min(y[h].sum(), y[~h].sum()) < 15:
            return None
        x = together(cover, ground, usual(ground[h], y[h]))
        score = x @ (rounded(x[h], y[h], fit(x[h], y[h], RIDGE)) / STEP)
        a, b = score[~h & (y == 1)], score[~h & (y == 0)]
        out.append((auc(a, b), (a > 0).mean(), (b > 0).mean()))
    return np.mean(out, 0)


def final(s):
    checked = test(s)
    if checked is None or checked[0] < WORTHWHILE:
        return None
    cover, ground, y, _ = sample(s)
    warm = usual(ground, y)
    x = together(cover, ground, warm)
    return np.r_[np.int8(warm * 2), rounded(x, y, fit(x, y, RIDGE))]


def load():
    global X, GROUND, SEA_LEVEL, GRID, LAT, LON, TAXA, START, V, BLOCK, BLOCKS, BLOCK_START
    p = np.load("work/habitat_points.npz")
    X = np.load("work/habitat_x.npy", mmap_mode="r")
    GROUND = np.load("work/habitat_terrain.npy", mmap_mode="r")
    LAT, LON = 90 - p["lat"], p["lon"] + 180
    GRID = np.round(np.load("work/sea_level.npy") * 10).astype("<i2")
    around = np.c_[GRID[:, -1:], GRID, GRID[:, :1]] / 10
    SEA_LEVEL = map_coordinates(around, [LAT - 0.5, LON + 0.5], order=1, mode="nearest").astype(np.float32)
    BLOCK = np.floor(LAT * 4).astype(np.int32) * 1440 + np.floor(LON * 4).astype(np.int32)
    V = len(p["taxon"])  # the visits come after the records, sorted by block
    TAXA, START = np.unique(p["taxon"], return_index=True)
    START = np.r_[START, V]
    BLOCKS, BLOCK_START = np.unique(BLOCK[V:], return_index=True)
    BLOCK_START = np.r_[BLOCK_START, len(BLOCK) - V]


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("mode", choices=("test", "export"))
    p.add_argument("out", nargs="?")
    p.add_argument("--species", type=int, help="a random sample of this many")
    args = p.parse_args()
    load()
    t = time.time()
    s = np.arange(len(TAXA))
    if args.species:
        s = np.sort(np.random.default_rng(0).choice(s, args.species, replace=False))
    with mp.get_context("fork").Pool(4) as pool:
        out = pool.map(test if args.mode == "test" else final, s, chunksize=32)
    if args.mode == "test":
        r = np.array([v for v in out if v is not None])
        print(len(r), "species with records enough in both halves,", round(time.time() - t), "s")
        print("AUC, suitable share of its records, and of the other places:", r.mean(0).round(3))
        print("AUC, 10th to 90th percentile:", np.percentile(r[:, 0], [10, 25, 50, 75, 90]).round(3))
        np.savez("work/habitat_test.npz", taxa=TAXA[[i for i, v in zip(s, out) if v is not None]], result=r)
        return
    s, out = zip(*((i, w) for i, w in zip(s, out) if w is not None))
    rows = np.zeros(len(s), [("id", "<u4"), ("numbers", "i1", 1 + WEIGHTS)])
    rows["id"], rows["numbers"] = TAXA[list(s)], np.array(out)
    with open(args.out, "wb") as f:
        f.write(b"SHB2" + struct.pack("<I", len(s)) + GRID.tobytes() + rows.tobytes())
        print(len(s), "species", f.tell() / 1e6, "MB", round(time.time() - t), "s")


if __name__ == "__main__":
    main()
