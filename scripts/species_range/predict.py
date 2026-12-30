#!/usr/bin/env python3
"""Where can a species be found, and what can be found here? Needs only numpy.

  python3 predict.py species_range_model.npz at 47.6 -122.3 --top 20
  python3 predict.py species_range_model.npz at 47.6 -122.3 --species "Ensatina eschscholtzii"
  python3 predict.py species_range_model.npz map "Ensatina eschscholtzii" out.npy   # 1800x3600, 0.1 degree, NaN at sea

margin > 0 means "may be found here" (score minus the species' own threshold).
"""

import argparse
import sys

import numpy as np


def xyz(lat, lon):
    lat, lon = np.radians(lat), np.radians(lon)
    return np.stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)], -1).astype(
        np.float32
    )


class Model:
    def __init__(self, path):
        self.d = dict(np.load(path))
        self.names = {n.lower(): i for i, n in enumerate(self.d["latin"])}
        self.grid_lat = 90 - (self.d["grid"] // 3600 + 0.5) / 10
        self.grid_lon = -180 + (self.d["grid"] % 3600 + 0.5) / 10

    def trunk(self, x):
        d = self.d
        x = np.maximum(x @ d["t.0.weight"].T + d["t.0.bias"], 0)
        for k in range(2, 6):
            y = np.maximum(x @ d[f"t.{k}.a.weight"].T + d[f"t.{k}.a.bias"], 0)
            x = x + np.maximum(y @ d[f"t.{k}.b.weight"].T + d[f"t.{k}.b.bias"], 0)
        return x

    def attributes(self, i):
        return self.d["grid_x"][i].astype(np.float32) / self.d["grid_scale"]

    def distance_km(self, s, points):
        c = self.d["rec"][self.d["rec_off"][s] : self.d["rec_off"][s + 1]]
        rec = xyz(90 - (c // 1440 + 0.5) / 4, -180 + (c % 1440 + 0.5) / 4)
        dot = np.concatenate([(points[i : i + 20000] @ rec.T).max(1) for i in range(0, len(points), 20000)])
        return 6371 * np.arccos(np.clip(dot, -1, 1))

    def margin(self, s, i):
        """Score minus threshold for species s at grid rows i."""
        env = (
            np.concatenate(
                [
                    self.trunk(self.attributes(j)) @ self.d["W"][s].astype(np.float32)
                    for j in np.array_split(i, len(i) // 200000 + 1)
                ]
            )
            + self.d["b"][s]
        )
        d = self.distance_km(s, xyz(self.grid_lat[i], self.grid_lon[i]))
        return env - self.d["beta"] * np.log1p(d / 200) - self.d["threshold"][s]

    def at(self, lat, lon):
        """Margins of every species at the nearest land grid cell."""
        i = int(np.argmax(xyz(self.grid_lat, self.grid_lon) @ xyz(lat, lon)))
        env = self.d["W"].astype(np.float32) @ self.trunk(self.attributes(np.array([i])))[0] + self.d["b"]
        p, c = xyz(lat, lon), self.d["rec"]
        dot = xyz(90 - (c // 1440 + 0.5) / 4, -180 + (c % 1440 + 0.5) / 4) @ p
        km = 6371 * np.arccos(np.clip(np.maximum.reduceat(dot, self.d["rec_off"][:-1]), -1, 1))
        return env - self.d["beta"] * np.log1p(km / 200) - self.d["threshold"], env, km


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("model")
    q = p.add_subparsers(dest="cmd", required=True)
    a = q.add_parser("at")
    a.add_argument("lat", type=float)
    a.add_argument("lon", type=float)
    a.add_argument("--species")
    a.add_argument("--top", type=int, default=20)
    a = q.add_parser("map")
    a.add_argument("species")
    a.add_argument("out")
    args = p.parse_args()
    m = Model(args.model)
    if args.species and args.species.lower() not in m.names:
        sys.exit(f"{args.species}: not one of the {len(m.names)} species (use the scientific name)")
    s = m.names[args.species.lower()] if args.species else None
    if args.cmd == "map":
        g = np.full(1800 * 3600, np.nan, np.float32)
        g[m.d["grid"]] = m.margin(s, np.arange(len(m.d["grid"])))
        np.save(args.out, g.reshape(1800, 3600))
        print(f"wrote {args.out}; may occur on {(g > 0).sum() / len(m.d['grid']):.1%} of land grid cells")
        return
    margin, env, km = m.at(args.lat, args.lon)
    for i in (
        [s]
        if s is not None
        else np.argsort(-np.nan_to_num(env - m.d["beta"] * np.log1p(km / 200), nan=-99))[: args.top]
    ):
        print(
            f"{m.d['latin'][i]:35} {m.d['common'][i]:35} margin {margin[i]:+.1f}  "
            f"{'may occur' if margin[i] > 0 else 'unlikely'}  nearest record {km[i]:.0f} km"
        )


if __name__ == "__main__":
    main()
