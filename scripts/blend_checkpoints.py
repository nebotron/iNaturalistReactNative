#!/usr/bin/env python3
"""
Average the weights of several checkpoints from one warm-started run.

A warm start and the epochs trained from it stay close enough in weight space
that their average is itself a working detector, usually a steadier one than
any of them, at no extra cost on the phone. Give a checkpoint a weight with
PATH=WEIGHT (default 1). The warm start is /tmp/deployed_warmstart.pt.

Each BatchNorm is folded into its convolution first. Averaged as separate
tensors, their product isn't the average of the products: with a warm start
rebuilt from the shipped ONNX, whose BatchNorm statistics are calibrated anew,
that cost about 0.004 IoU at equal shares. The result exports as usual but can't be trained
further: convert its ONNX with onnx_to_pt.py for that.

Usage:
    python3 scripts/blend_checkpoints.py OUT.pt A.pt[=W] B.pt[=W] ...
"""

from __future__ import annotations

import sys

import torch


def load( path: str ):
    ckpt = torch.load( path, weights_only=False, map_location="cpu" )
    # Training checkpoints keep the weights in "ema" and leave "model" empty.
    return ( ckpt.get( "ema" ) or ckpt["model"] ).float().eval().fuse( verbose=False )


def main() -> None:
    if len( sys.argv ) < 3:
        sys.exit( __doc__ )
    out = sys.argv[1]
    parts = []
    for arg in sys.argv[2:]:
        path, _, weight = arg.partition( "=" )
        parts.append( ( load( path ), float( weight or 1 ) ) )
    total = sum( w for _, w in parts )
    model = parts[-1][0]
    states = [( m.state_dict(), w / total ) for m, w in parts]
    keys = set( states[0][0] )
    if any( set( s ) != keys for s, _ in states ):
        sys.exit( "The checkpoints have different tensors; blend epochs of one run." )
    blended = {
        k: sum( s[k] * w for s, w in states ) if v.is_floating_point() else v
        for k, v in model.state_dict().items()
    }
    model.load_state_dict( blended, strict=True )
    torch.save( { "model": model, "epoch": -1, "best_fitness": None, "optimizer": None,
                  "train_args": {}, "date": "", "version": "" }, out )
    print( f"Wrote {out}: " + ", ".join( f"{w / total:.2f}" for _, w in parts ) )


if __name__ == "__main__":
    main()
