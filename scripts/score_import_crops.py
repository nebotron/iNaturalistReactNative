#!/usr/bin/env python3
"""
Score one model, or compare two, on crops made while importing photos.

Reads caches written by cache_detections.py over import_crops.json or
import_crops_heldout.json (both from pull_logs.py). Crops that corrected the
detector are scored apart from those that accepted its framing: accepted ones
agree with the model that suggested them, so they flatter it. The confidence
interval resamples whole groups of photos taken together, as they are often
near copies.

Usage:
    python3 scripts/score_import_crops.py DETS.npz [NEW.npz]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert( 0, str( Path( __file__ ).parent ) )
from sweep_crop import bounds_array, load, score

ENTRIES_PATH = Path( __file__ ).parent.parent / "import_crops.json"


def crop_scores( dets, truths, sizes ) -> np.ndarray:
    # The app shows the whole photo when the detector finds nothing
    whole = np.tile( [0.0, 0.0, 1.0, 1.0], ( len( dets ), 1 ) )
    return score( bounds_array( dets, whole, 0.0 ), truths, sizes )[0]


def group_interval( deltas: np.ndarray, groups: np.ndarray ) -> tuple[float, float]:
    _, index = np.unique( groups, return_inverse=True )
    sums, counts = np.bincount( index, deltas ), np.bincount( index )
    picks = np.random.default_rng( 0 ).integers( len( sums ), size=( 4000, len( sums ) ) )
    means = sums[picks].sum( axis=1 ) / counts[picks].sum( axis=1 )
    return tuple( np.percentile( means, [2.5, 97.5] ) )


def main() -> None:
    ap = argparse.ArgumentParser( description=__doc__,
                                  formatter_class=argparse.RawDescriptionHelpFormatter )
    ap.add_argument( "npz" )
    ap.add_argument( "new_npz", nargs="?" )
    args = ap.parse_args()

    dets, truths, sizes, urls, _ = load( Path( args.npz ) )
    old = crop_scores( dets, truths, sizes )
    new = None
    if args.new_npz:
        new_dets, _, _, new_urls, _ = load( Path( args.new_npz ) )
        if list( urls ) != list( new_urls ):
            sys.exit( "The two caches cover different photos; cache both again." )
        new = crop_scores( new_dets, truths, sizes )

    entries = { e["url"]: e for e in json.loads( ENTRIES_PATH.read_text() ) }
    kinds = np.array( [entries[u]["kind"] for u in urls] )
    groups = np.array( [entries[u]["group"] for u in urls] )
    for name, picked in ( ( "all", kinds != "" ), ( "corrected", kinds == "corrected" ),
                          ( "accepted", kinds == "accepted" ) ):
        if not picked.any():
            continue
        line = f"{name:<10} n={picked.sum():<5} IoU {old[picked].mean():.4f}"
        if new is not None:
            low, high = group_interval( ( new - old )[picked], groups[picked] )
            line += ( f" → {new[picked].mean():.4f}  "
                      f"{( new - old )[picked].mean():+.4f}, 95% CI [{low:+.4f}, {high:+.4f}]" )
        print( line )


if __name__ == "__main__":
    main()
