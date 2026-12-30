"""Species for the small comparison models: work/devcols.npy (choosing) and work/testcols.npy (reporting)."""

import numpy as np

taxa = np.load("work/obs.npz")["taxa"]
is_test = lambda t: ((t.astype(np.int64) * 2654435761) % 2**32 // 2**16) % 2 == 1  # noqa: E731
for name, seed, side in (("dev", 0, False), ("test", 11, True)):
    rng, pick = np.random.default_rng(seed), []
    for f, n in (("iucn", 900), ("snt", 300), ("splot", 900)):
        t = np.intersect1d(np.load(f"work/{f}.npz")["taxa"], taxa)
        pick.append(rng.permutation(t[is_test(t) == side])[:n])
    pick.append(rng.permutation(taxa[is_test(taxa) == side])[:500])
    np.save(f"work/{name}cols.npy", np.flatnonzero(np.isin(taxa, np.concatenate(pick))))
