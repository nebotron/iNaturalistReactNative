"""Average one 100 m land-cover fraction layer to 30 arcseconds."""

import sys, time, numpy as np, rasterio
from rasterio.enums import Resampling
from rasterio.windows import Window

k = sys.argv[1]
t = time.time()
out = np.full((21600, 43200), 255, np.uint8)
with rasterio.open(f"dl/lc/{k}.tif") as d:
    print(k, d.shape, d.nodata, d.overviews(1), d.bounds.top, d.bounds.bottom, flush=True)
    R = d.height
    n = int(round((d.bounds.top - d.bounds.bottom) * 120))
    r0 = int(round((90 - d.bounds.top) * 120))
    st = 600
    for a in range(0, n, st):
        x = d.read(
            1,
            window=Window(0, a * R / n, d.width, st * R / n),
            out_shape=(st, 43200),
            resampling=Resampling.average,
            masked=False,
        )
        out[r0 + a : r0 + a + st] = x
out[out > 100] = 255
np.save(f"work/lc_{k}.npy", out)
print(k, "done", time.time() - t, [(out == 255).mean(), out[out <= 100].mean()])
