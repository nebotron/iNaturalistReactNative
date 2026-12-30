"""Land cover at each point: the 1 km cell itself and the ~10 km neighbourhood."""

import sys, numpy as np
from scipy.ndimage import uniform_filter

k = sys.argv[1]
a = np.load(f"work/lc_{k}.npy", mmap_mode="r")
S = {p: np.load(f"work/{p}points.npz")["cells"] for p in ("", "sp_")}
O = {p: (np.zeros(len(c), np.float32), np.zeros(len(c), np.float32)) for p, c in S.items()}
for s in range(0, 21600, 1200):
    s0 = max(0, s - 5)
    b = np.asarray(a[s0 : s + 1205]).astype(np.float32)
    ok = (b <= 100).astype(np.float32)
    b *= ok
    w = uniform_filter(b, 11) / np.maximum(uniform_filter(ok, 11), 0.001)
    for p, C in S.items():
        r, c = (C // 43200, C % 43200)
        i = slice(*np.searchsorted(r, [s, s + 1200]))
        O[p][0][i] = b[r[i] - s0, c[i]]
        O[p][1][i] = w[r[i] - s0, c[i]]
for p, (x, y) in O.items():
    np.save(f"work/{p}f_lc_{k}.npy", x)
    np.save(f"work/{p}f_lcw_{k}.npy", y)
    print(k, p, x.mean(), y.mean())
