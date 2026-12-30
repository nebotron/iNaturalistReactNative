"""Height, slope and ridge or valley at each place, by the app's own code (work/habitat_terrain.npy), and the yearly mean
temperature everywhere if it were at sea level (work/sea_level.npy, 1 degree, north first).

Elevation is from the Terrain Tiles on AWS at zoom 10, ~7 GB read over HTTP. Temperature is ERA5's 1990-2019 mean from
WeatherBench 2 (Copernicus licence), moved to sea level by ERA5's own surface height. Needs opencv-python-headless,
requests and numcodecs.
"""

import ctypes
import itertools
import json
import multiprocessing as mp
import time
from concurrent.futures import ThreadPoolExecutor

import cv2
import numcodecs
import numpy as np
import requests
from habitat_features import compile_core
from scipy.ndimage import map_coordinates

ZOOM = 10
TILES = 2**ZOOM
LAPSE = 0.0065
URL = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{ZOOM}/%d/%d.png"
ERA5 = "https://storage.googleapis.com/weatherbench2/datasets/"
CLIMATE = ERA5 + "era5-hourly-climatology/1990-2019_6h_512x256_equiangular_conservative.zarr/2m_temperature"
SURFACE = ERA5 + "era5/1959-2022-6h-512x256_equiangular_conservative.zarr/geopotential_at_surface"
SOURCE = """
#include "%s"
int ground( const uint8_t *rgb, int row, const float *xy, int n, float *out ) {
  HabitatGround g;
  if ( !habitatPrepareGround( &g, rgb, row ) ) return 0;
  for ( int i = 0; i < n; i++ ) habitatGroundAt( &g, xy[2 * i], xy[2 * i + 1], out + 3 * i );
  habitatGroundFree( &g );
  return 1;
}
"""


def pointer(a, kind):
    return a.ctypes.data_as(ctypes.POINTER(kind))


def fetch(session, url):
    for attempt in range(6):
        try:
            r = session.get(url, timeout=60)
            if r.status_code == 200:
                return r.content
        except requests.RequestException:
            pass
        time.sleep(0.3 * 2**attempt)
    raise RuntimeError("Couldn't get " + url)


def zarr(url):
    """A whole array, its first two axes averaged a chunk at a time if it has four."""
    with requests.Session() as s:
        meta = json.loads(fetch(s, url + "/.zarray"))
        codec = numcodecs.get_codec(meta["compressor"])
        shape, chunks = meta["shape"], meta["chunks"]
        total, n = 0, 0
        for c in itertools.product(*(range(-(-a // b)) for a, b in zip(shape, chunks))):
            a = np.frombuffer(codec.decode(fetch(s, url + "/" + ".".join(map(str, c)))), meta["dtype"]).reshape(chunks)
            if len(shape) == 2:
                return a
            a = a[: shape[0], : shape[1] - c[1] * chunks[1]]
            total, n = total + a.sum((0, 1), dtype=np.float64), n + a.shape[0] * a.shape[1]
        return total / n


def sea_level():
    # Both are longitude (from 0 E) x latitude (from the south), at cell centers
    kelvin, height = zarr(CLIMATE), zarr(SURFACE) / 9.80665
    t = (kelvin - 273.15 + LAPSE * np.maximum(height, 0)).T[::-1]
    lat, lon = np.meshgrid(np.arange(180) + 0.5, (np.arange(360) + 0.5 + 180) % 360, indexing="ij")
    at = [lat / 180 * 256 - 0.5, lon / 360 * 512 - 0.5 + 1]
    return map_coordinates(np.c_[t[:, -1:], t, t[:, :1]], at, order=1, mode="nearest").astype(np.float32)


def work(tiles):
    with requests.Session() as s, ThreadPoolExecutor(16) as threads:
        s.mount("https://", requests.adapters.HTTPAdapter(pool_maxsize=16))
        out = []
        images = threads.map(lambda k: fetch(s, URL % (KEYS[k] % TILES, KEYS[k] // TILES)), tiles)
        for k, image in zip(tiles, images):
            i = ORDER[START[k] : START[k + 1]]
            rgb = np.ascontiguousarray(cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR)[..., ::-1])
            xy = np.ascontiguousarray(np.c_[X[i] % 1, Y[i] % 1] * 256, np.float32)
            v = np.zeros((len(i), 3), np.float32)
            assert CORE(
                pointer(rgb, ctypes.c_uint8),
                int(KEYS[k] // TILES),
                pointer(xy, ctypes.c_float),
                len(i),
                pointer(v, ctypes.c_float),
            )
            out.append((i, v))
    return np.concatenate([i for i, _ in out]), np.concatenate([v for _, v in out])


if __name__ == "__main__":
    cv2.setNumThreads(1)
    t = time.time()
    grid = sea_level()
    np.save("work/sea_level.npy", grid)
    print("sea level temperatures", grid.min(), grid.max(), round(time.time() - t), "s", flush=True)
    p = np.load("work/habitat_points.npz")
    lat, lon = p["lat"].astype("f8").clip(-85, 85), p["lon"].astype("f8")
    X = (lon + 180) / 360 * TILES % TILES
    Y = (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * TILES
    key = Y.astype(int) * TILES + X.astype(int)
    ORDER = np.argsort(key, kind="stable")
    KEYS, START = np.unique(key[ORDER], return_index=True)
    START = np.r_[START, len(key)]
    CORE = compile_core(SOURCE).ground
    out = np.zeros((len(key), 3), np.float32)
    with mp.get_context("fork").Pool(8) as pool:
        for k, (i, v) in enumerate(pool.imap_unordered(work, np.array_split(np.arange(len(KEYS)), 400))):
            out[i] = v
            if k % 100 == 0:
                print(k, "of 400", round(time.time() - t), "s", flush=True)
    np.save("work/habitat_terrain.npy", out)
    print("done", round(time.time() - t), "s")
