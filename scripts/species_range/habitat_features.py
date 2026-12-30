"""Land cover around each place, by the app's own code (work/habitat_x.npy): habitat_features.py [CELL ...]

Reads ESA WorldCover 2021's 40 m overview over HTTP, ~10 GB in all. Needs a C compiler. With 3 degree cells named, like
N45W123, does only those and prints how long they took.
"""

import ctypes
import multiprocessing as mp
import os
import subprocess
import sys
import tempfile
import time

import numpy as np
import rasterio
from rasterio.windows import Window

HEADER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../ios/iNaturalistReactNative/HabitatTile.h")
URL = "/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_%s_Map.tif"
SIZE = 9000  # pixels across a 3 degree cell
PART = 500
FEATURES = 25  # without the terrain's, which are in habitat_terrain.py
SOURCE = """
#include "%s"
int features( const uint8_t *codes, int w, int h, float m, const int *xy, int n, uint8_t *out ) {
  uint8_t *classes = malloc( (size_t)w * h );
  for ( size_t i = 0; i < (size_t)w * h; i++ ) classes[i] = habitatClass( codes[i] );
  HabitatLand map;
  if ( !habitatPrepare( &map, classes, w, h, m ) ) return 0;
  for ( int i = 0; i < n; i++ ) {
    float f[HABITAT_COVER_FEATURES];
    habitatFeaturesAt( &map, xy[2 * i], xy[2 * i + 1], f );
    for ( int j = 0; j < HABITAT_COVER_FEATURES; j++ ) out[i * HABITAT_COVER_FEATURES + j] = (uint8_t)lroundf( f[j] * 200 );
  }
  habitatFree( &map );
  free( classes );
  return 1;
}
"""


def compile_core(source=SOURCE):
    folder = tempfile.mkdtemp()
    with open(folder + "/f.c", "w") as f:
        f.write(source % os.path.abspath(HEADER))
    subprocess.check_call(["cc", "-O2", "-shared", "-fPIC", "-o", folder + "/f.so", folder + "/f.c", "-lm"])
    return ctypes.CDLL(folder + "/f.so")


def name(cell):
    lat, lon = 87 - cell // 120 * 3, cell % 120 * 3 - 180
    return f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}{'E' if lon >= 0 else 'W'}{abs(lon):03d}"


def of_cell(cell):
    i = np.arange(*np.searchsorted(CELL, [cell, cell + 1]))
    out = np.zeros((len(i), FEATURES), np.uint8)
    y = np.clip((Y[i] - cell // 120 * 3) / 3 * SIZE, 0, SIZE - 1).astype(int)
    x = np.clip((X[i] - cell % 120 * 3) / 3 * SIZE, 0, SIZE - 1).astype(int)
    for attempt in range(5):
        try:
            with rasterio.open(URL % name(cell), overview_level=1) as d:
                a = d.read(1)
            break
        except rasterio.errors.RasterioIOError as e:
            if "404" in str(e) or "does not exist" in str(e) or "not recognized" in str(e):
                return cell, None  # all sea
            time.sleep(2**attempt)
    else:
        raise RuntimeError("Couldn't read " + name(cell))
    part = y // PART * 100 + x // PART
    order = np.argsort(part, kind="stable")
    for group in np.split(order, np.flatnonzero(np.diff(part[order])) + 1):
        top, left = y[group[0]] // PART * PART, x[group[0]] // PART * PART
        lat = np.radians(90 - cell // 120 * 3 - (top + PART / 2) / SIZE * 3)
        m = 111320 * 3 / SIZE  # down; across, a pixel is this times the cosine of the latitude
        pad = int(np.ceil(1000 / m)) + 1
        wide = int(np.ceil(1000 / m / np.cos(lat))) + 1
        y0, y1 = max(0, top - pad), min(SIZE, top + PART + pad)
        x0, x1 = max(0, left - wide), min(SIZE, left + PART + wide)
        # Square pixels, as on the app's Web Mercator tiles
        w = max(2, round((x1 - x0) * np.cos(lat)))
        source = x0 + ((np.arange(w) + 0.5) * (x1 - x0) / w).astype(int)
        codes = np.ascontiguousarray(a[y0:y1][:, source])
        at = np.c_[((x[group] - x0) * w / (x1 - x0)).astype(int).clip(0, w - 1), y[group] - y0]
        xy, f = np.ascontiguousarray(at, np.int32), np.zeros((len(group), FEATURES), np.uint8)
        ptr = lambda v, t: v.ctypes.data_as(ctypes.POINTER(t))
        ok = CORE(
            ptr(codes, ctypes.c_uint8),
            w,
            int(y1 - y0),
            ctypes.c_float(m),
            ptr(xy, ctypes.c_int),
            len(group),
            ptr(f, ctypes.c_uint8),
        )
        assert ok
        out[group] = f
    return cell, out


if __name__ == "__main__":
    os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MULTIPLEX="YES", GDAL_CACHEMAX="100")
    p = np.load("work/habitat_points.npz")
    Y, X = 90 - p["lat"].astype("f8"), p["lon"].astype("f8") + 180
    CELL = (Y // 3).astype(int) * 120 + (X // 3).astype(int) % 120
    order = np.argsort(CELL, kind="stable")
    Y, X, CELL = Y[order], X[order], CELL[order]
    CORE = compile_core().features
    cells, n = np.unique(CELL, return_counts=True)
    only = sys.argv[1:]
    if only:
        cells = [c for c in cells if name(c) in only]
    total = np.zeros((len(Y), FEATURES), np.uint8)
    t, sea = time.time(), 0
    with mp.get_context("fork").Pool(6) as pool:
        for k, (cell, f) in enumerate(pool.imap_unordered(of_cell, cells)):
            i = slice(*np.searchsorted(CELL, [cell, cell + 1]))
            if f is None:
                sea += i.stop - i.start
            else:
                total[order[i]] = f
            if k % 100 == 0 or only:
                print(k, "of", len(cells), name(cell), round(time.time() - t), "s", flush=True)
    print("points with no land cover", sea, "seconds", round(time.time() - t))
    if not only:
        np.save("work/habitat_x.npy", total)
