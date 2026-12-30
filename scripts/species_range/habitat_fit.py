"""What land cover each species favors, from habitat_features.py's output.

Usage: habitat_fit.py test [--species N]        # accuracy on places kept out of the fit
       habitat_fit.py export species_habitats.bin

A species' records are compared with places in the same 0.25 degree blocks where people recorded anything, ten for
each, so neither where people go nor which region it lives in is taken for a preference. The fit is a logistic
regression, its weights held toward 0. A place suits the species if it outscores FOUND_LESS of its own records.
The file leaves out species whose habitat doesn't tell their records from those places in the half of the world kept
out of the fit (AUC under WORTHWHILE), or that have too few records to check.

The file, little-endian: "SHAB", uint32 species count, then per species, sorted by taxon id, uint32 taxon id and
25 int8, the weights (HabitatTile.h) in units of 1/STEP. The threshold is taken off the class weights, exactly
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

OTHERS, RIDGE, FOUND_LESS, STEP = 10, 2.0, 0.2, 20
WORTHWHILE = 0.55
CLASSES = 11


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
    """A species' records and the places they're compared with: features, labels, 2 degree halves."""
    i = np.arange(START[s], START[s + 1])
    rng = np.random.default_rng(int(TAXA[s]))
    j = np.searchsorted(BLOCKS, BLOCK[i])
    n = BLOCK_START[j + 1] - BLOCK_START[j]
    pick = BLOCK_START[j][:, None] + (rng.random((len(i), OTHERS)) * n[:, None]).astype(int)
    k = np.r_[i, V + pick.ravel()]
    big = (LAT[k] // 2).astype(int) + (LON[k] // 2).astype(int)
    return X[k].astype(np.float32) / 200, np.r_[np.ones(len(i)), np.zeros(pick.size)], big % 2 == 0


def test(s):
    x, y, half = sample(s)
    out = []
    for h in (half, ~half):
        if min(y[h].sum(), y[~h].sum()) < 15:
            return None
        w = fit(x[h], y[h], RIDGE)
        score = x @ w
        cut = np.quantile(score[h & (y == 1)], FOUND_LESS)
        a, b = score[~h & (y == 1)], score[~h & (y == 0)]
        out.append((auc(a, b), (a > cut).mean(), (b > cut).mean()))
    return np.mean(out, 0)


def final(s):
    checked = test(s)
    if checked is None or checked[0] < WORTHWHILE:
        return None
    x, y, _ = sample(s)
    w = fit(x, y, RIDGE)
    w[:CLASSES] -= np.quantile(x[y == 1] @ w, FOUND_LESS)
    return np.clip(np.round(w * STEP), -127, 127).astype(np.int8)


def load(points="work/habitat_points.npz", features="work/habitat_x.npy"):
    global X, LAT, LON, TAXA, START, V, BLOCK, BLOCKS, BLOCK_START
    p = np.load(points)
    X = np.load(features, mmap_mode="r")
    LAT, LON = 90 - p["lat"], p["lon"] + 180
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
    rows = np.zeros(len(s), [("id", "<u4"), ("weights", "i1", 25)])
    rows["id"], rows["weights"] = TAXA[list(s)], np.array(out)
    with open(args.out, "wb") as f:
        f.write(b"SHAB" + struct.pack("<I", len(s)) + rows.tobytes())
        print(len(s), "species", f.tell() / 1e6, "MB", round(time.time() - t), "s")


if __name__ == "__main__":
    main()
