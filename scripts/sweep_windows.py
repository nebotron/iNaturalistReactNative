#!/usr/bin/env python3
"""
Try windows aimed by what the detector's fixed views (cache_detections.VIEWS)
found: how large to draw their box, and how sure to be before skipping them.

cache runs the fixed views and each window once per photo; sweep then scores
stopping rules in seconds. A window is b<rank>f<fill %>s<side>[h]: aimed at that
fused box (0 the best), its longer side drawn at that share of the canvas, h for
mirrored. Each run's weight (cache_detections) applies when sweeping, so weights can
be tried without caching again. The app's are b0f60s384h and b1f60s384. Cost is in 640x640 runs.

Usage:
    python3 scripts/sweep_windows.py cache MODEL.onnx OUT.npz CROPS.json [WINDOW,...]
    python3 scripts/sweep_windows.py sweep OUT.npz [WINDOW,WINDOW]
"""

from __future__ import annotations

import itertools
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert( 0, str( Path( __file__ ).parent ) )
import cache_detections as cd
from sweep_crop import bounds_array, score

SHIPPED = [f"b0f60s{cd.WINDOW_SIDE}h", f"b1f60s{cd.WINDOW_SIDE}"]
BELOW = ( 0.0, 0.3, 0.4, 0.5, 0.6, 0.7, 2.0 )  # 0: never run it, 2: always


def parse( window: str ):
    rank, fill, side, mirrored = re.fullmatch( r"b(\d)f(\d+)s(\d+)(h?)", window ).groups()
    return int( rank ), int( fill ) / 100, int( side ), bool( mirrored )


def _job( args ):
    path, windows = args
    img = Image.open( path ).convert( "RGB" )
    runs = [cd.detect_view( img, v ) for v in cd.VIEWS]
    fused = cd.fuse_views( runs )
    for rank, fill, side, mirrored in map( parse, windows ):
        runs.append( cd.detect_window( img, fused[rank], mirrored, side=side, fill=fill )
                     if len( fused ) > rank else None )
    return runs


def cache( model: str, out: str, crops: str, windows: list ) -> None:
    entries = cd.load_entries( Path( crops ) )
    with ProcessPoolExecutor( 4, initializer=cd._init, initargs=( model, ) ) as ex:
        runs = list( ex.map( _job, [( str( e[1] ), windows ) for e in entries], chunksize=16 ) )
    table = np.empty( ( len( runs ), len( cd.VIEWS ) + len( windows ) ), object )
    for i, row in enumerate( runs ):
        for j, boxes in enumerate( row ):
            table[i, j] = boxes
    np.savez_compressed( out, runs=table, windows=windows, truths=np.array( [e[0] for e in entries] ),
                         sizes=np.array( [e[2] for e in entries] ), urls=np.array( [e[3] for e in entries] ) )


def detect( runs, columns, below, costs ):
    """detect_subject from cached runs: the fused boxes, and what they cost."""
    used, cost = [cd.weighted( r, k ) for r, k in zip( runs, cd.VIEW_WEIGHTS )], costs[0]
    fused = cd.fuse_views( used )
    for column, limit, weight, extra in zip( columns, below, cd.WINDOW_WEIGHTS, costs[1:] ):
        if runs[column] is None or fused[0, 4] >= limit:
            break
        used.append( cd.weighted( runs[column], weight ) )
        cost += extra
        fused = cd.fuse_views( used )
    return fused, cost


def sweep( npz: str, windows: list ) -> None:
    z = np.load( npz, allow_pickle=True )
    names, imports = list( z["windows"] ), np.array( [u.startswith( "import:" ) for u in z["urls"]] )
    whole = np.tile( [0.0, 0.0, 1.0, 1.0], ( len( imports ), 1 ) )
    columns = [len( cd.VIEWS ) + names.index( w ) for w in windows]
    costs = [sum( ( cd.parse_view( v )[3] / 640 ) ** 2 for v in cd.VIEWS )]
    costs += [( parse( w )[2] / 640 ) ** 2 for w in windows]
    for below in itertools.product( BELOW, repeat=len( windows ) ):
        if below[0] == 0 and any( below ):
            continue
        found = [detect( r, columns, below, costs ) for r in z["runs"]]
        s = score( bounds_array( [f for f, _ in found], whole, 0.0 ), z["truths"], z["sizes"] )[0]
        line = f"below {below}  cost {np.mean( [c for _, c in found] ):.2f}  crop log {s[~imports].mean():.4f}"
        print( line + ( f"  imports {s[imports].mean():.4f}" if imports.any() else "" ) )


if __name__ == "__main__":
    if len( sys.argv ) < 3:
        sys.exit( __doc__ )
    if sys.argv[1] == "cache":
        cache( *sys.argv[2:5], sys.argv[5].split( "," ) if len( sys.argv ) > 5 else SHIPPED )
    else:
        sweep( sys.argv[2], sys.argv[3].split( "," ) if len( sys.argv ) > 3 else SHIPPED )
