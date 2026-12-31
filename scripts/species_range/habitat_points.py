"""iNaturalist records -> the places habitat preferences are learned from (work/habitat_points.npz).

Usage: habitat_points.py species_range_pngs.bin observations.csv.gz (or species_ranges.bin; both list the species first)

Takes research-grade records located to within 50 m, one per person, species and ~100 m cell, up to 400 per species.
`visits` are what they're compared with: where people recorded anything at all, up to 1,500 per 0.25 degree block.
"""

import struct
import subprocess
import sys

import numpy as np
import pyarrow as pa
import pyarrow.compute as c
import pyarrow.csv as pc

PER_SPECIES, PER_BLOCK, FEWEST = 400, 1500, 40


def species_in(path):
    f = open(path, "rb").read()
    n, w, h, _ = struct.unpack("<4I", f[4:20])
    at = 20 if f[:4] == b"SRNG" else 24 + 2 * 2048 + (w + 7) // 8 * h
    return np.frombuffer(f, "<u4", n * 5, at).reshape(n, 5)[:, 0].astype(np.int32)


def records(path, ids):
    types = {
        "observer_id": pa.int32(),
        "latitude": pa.float64(),
        "longitude": pa.float64(),
        "positional_accuracy": pa.float64(),
        "taxon_id": pa.int32(),
    }
    unzip = subprocess.Popen(["rapidgzip", "-d", "-c", path], stdout=subprocess.PIPE)
    reader = pc.open_csv(
        pa.PythonFile(unzip.stdout),
        read_options=pc.ReadOptions(block_size=1 << 26),
        parse_options=pc.ParseOptions(delimiter="\t", quote_char=False),
        convert_options=pc.ConvertOptions(include_columns=[*types, "quality_grade"], column_types=types),
    )
    out = []
    for b in reader:
        good = c.and_(c.less_equal(b["positional_accuracy"], 50), c.equal(b["quality_grade"], "research"))
        b = b.filter(c.fill_null(c.and_(good, c.is_in(b["taxon_id"], pa.array(ids))), False))
        col = lambda k: b[k].to_numpy(zero_copy_only=False)
        fields = [col("latitude").astype("f4"), col("longitude").astype("f4"), col("taxon_id"), col("observer_id")]
        out.append(np.rec.fromarrays(fields, names="lat,lon,t,o"))
    if unzip.wait():
        sys.exit("Couldn't unzip " + path)
    return np.concatenate(out)


def firsts(keys, limit):
    """The first `limit` rows of each key, for sorted keys."""
    start = np.r_[0, np.flatnonzero(np.diff(keys)) + 1]
    return np.arange(len(keys)) - np.repeat(start, np.diff(np.r_[start, len(keys)])) < limit


def main():
    ids = species_in(sys.argv[1])
    a = records(sys.argv[2], ids)
    a = a[np.isfinite(a["lat"]) & np.isfinite(a["lon"])]
    a = a[np.random.default_rng(0).permutation(len(a))]
    cell = np.floor((90 - a["lat"].astype("f8")) * 1000).astype(np.int64) * 360000 + np.floor(
        (a["lon"].astype("f8") + 180) * 1000
    ).astype(np.int64)
    visit = cell * 2**21 % (2**61 - 1) ^ a["o"].astype(np.int64)  # a hash; the few collisions don't matter
    _, first = np.unique(visit, return_index=True)
    v = a[first]
    block = np.floor((90 - v["lat"]) * 4).astype(np.int32) * 1440 + np.floor((v["lon"] + 180) * 4).astype(np.int32)
    order = np.lexsort((first, block))
    v = v[order[firsts(block[order], PER_BLOCK)]]
    _, first = np.unique(visit * 1000003 + a["t"], return_index=True)
    order = first[np.lexsort((first, a["t"][first]))]
    order = order[firsts(a["t"][order], PER_SPECIES)]
    s = a[order]
    taxa, inverse, n = np.unique(s["t"], return_inverse=True, return_counts=True)
    s = s[n[inverse] >= FEWEST]
    print(len(a), "records", len(s), "used, of", (n >= FEWEST).sum(), "species;", len(v), "visits")
    np.savez("work/habitat_points.npz", lat=np.r_[s["lat"], v["lat"]], lon=np.r_[s["lon"], v["lon"]], taxon=s["t"])


if __name__ == "__main__":
    main()
