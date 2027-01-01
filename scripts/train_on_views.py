#!/usr/bin/env python3
"""
Train the subject detector on the canvases the app gives it.

Differs from ultralytics' own trainer in two ways:

  Views. Every batch is one of cache_detections.VIEWS with its scale and
  position jittered, drawn from the full 1024px photo. ultralytics shrinks each
  photo to 640px first and enlarges that to zoom, so the model never trained on
  detail as fine as the app's zoomed-in view shows. A box that runs off a
  zoomed-in canvas keeps its full size, as the app only trims boxes to the photo.

  Speed. Convolutions run in bfloat16 with channels-last tensors: 2.3x
  (YOLOv8n) to 2.9x (YOLOv8s) faster on a CPU with AMX (grep amx_bf16
  /proc/cpuinfo), and views average 0.72 of a 640x640 canvas.

Photos with an id of --heldout-from-id or more are never trained on. Each
epoch's EMA weights are saved as OUT/epochN.pt, for score_checkpoint.py, and
rerunning the same command resumes from OUT/last.pt.

--boxes mixes in photos from another data set, a JSON list of {path, box} whose
boxes (x, y, w, h, as fractions of the photo) should already be framed the way
the crop log's are, so many an epoch (--boxes-per-epoch, one number for each
epoch, the last repeating).

Usage:
    python3 scripts/train_on_views.py OUT_DIR --heldout-from-id 774055748
        [--weights deployed|yolo11s.pt|x.pt] [--epochs 8] [--lr 1e-4]
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image

sys.path.insert( 0, str( Path( __file__ ).parent ) )
from cache_detections import CACHE_DIR, MAX_WINDOW_EDGE, parse_view, window_offset
from pull_logs import PHOTO_RE

REPO_ROOT = Path( __file__ ).parent.parent
SMALL_FRACTION = 0.15
# The app's views; a window is aimed at the subject an earlier view found
TRAIN_VIEWS = ( "o914sq576", "o320sq384", "window384" )
MIN_VISIBLE = 0.3  # less of the subject than this on the canvas: nothing to find


def load_samples( json_path: Path, heldout_from_id: int, imports_path: Path | None = None ) -> list:
    """(path, (x, y, w, h)) of each photo to train on, small subjects twice."""
    samples = []
    imports = json.loads( imports_path.read_text() ) if imports_path else []
    if any( e["held_out"] for e in imports ):
        sys.exit( f"{imports_path} has held-out crops in it; use import_crops_train.json." )
    for e in json.loads( json_path.read_text() ) + imports:
        url = e.get( "url", "" )
        match = PHOTO_RE.search( url )
        if url.startswith( "import:" ):
            path = CACHE_DIR / f"import-{url[len( 'import:' ):]}.jpg"
        elif match and int( match.group( 1 ) ) < heldout_from_id:
            path = CACHE_DIR / f"{match.group( 1 )}.jpg"
        else:
            continue
        if not path.is_file() or not all( k in e for k in "xywh" ):
            continue
        box = tuple( float( e[k] ) for k in "xywh" )
        if box[2] <= 0 or box[3] <= 0:
            continue
        samples.append( ( str( path ), box ) )
        w, h = Image.open( path ).size
        if max( box[2] * w, box[3] * h ) / max( w, h ) < SMALL_FRACTION:
            samples.append( ( str( path ), box ) )
    return samples


def epoch_samples( samples: list, extra: list, counts: list, epoch: int ) -> list:
    """What to train on in an epoch: every sample, and the next share of `extra`."""
    share = [counts[min( e, len( counts ) - 1 )] for e in range( epoch + 1 )]
    start = sum( share[:-1] )
    return samples + [extra[( start + i ) % len( extra )] for i in range( share[-1] if extra else 0 )]


def jitter_colour( img: np.ndarray, rng: random.Random ) -> np.ndarray:
    """ultralytics' default HSV gains (0.015, 0.7, 0.4)."""
    import cv2
    r = [1 + rng.uniform( -1, 1 ) * g for g in ( 0.015, 0.7, 0.4 )]
    steps = np.arange( 256, dtype=np.float32 )
    hue, sat, val = cv2.split( cv2.cvtColor( img, cv2.COLOR_RGB2HSV ) )
    hue = cv2.LUT( hue, ( ( steps * r[0] ) % 180 ).astype( np.uint8 ) )
    sat = cv2.LUT( sat, np.clip( steps * r[1], 0, 255 ).astype( np.uint8 ) )
    val = cv2.LUT( val, np.clip( steps * r[2], 0, 255 ).astype( np.uint8 ) )
    return cv2.cvtColor( cv2.merge( ( hue, sat, val ) ), cv2.COLOR_HSV2RGB )


def draw( path: str, box, view: str, rng: random.Random ):
    """The photo in a jittered view, and its box (cx, cy, w, h, canvas = 1) or None."""
    img = Image.open( path ).convert( "RGB" )
    x, y, bw, bh = box
    longest = max( img.size )
    if view.startswith( "window" ):
        # What aimed_window looks at: most often the subject, sometimes elsewhere
        side = int( view[len( "window" ):] )
        size = max( bw * img.width, bh * img.height )
        # Any size, not only the usual 60%: trained on 35-90%, the model learned
        # that a small canvas means a big subject and lost small ones elsewhere
        fraction = math.exp( rng.uniform( math.log( 0.08 ), math.log( 0.9 ) ) )
        long_edge = min( MAX_WINDOW_EDGE, max( side, fraction * side / size * longest ) )
        cx, cy = x + bw * rng.uniform( 0.3, 0.7 ), y + bh * rng.uniform( 0.3, 0.7 )
        if rng.random() < 0.15:
            cx, cy = rng.random(), rng.random()
    else:
        _, long_edge, _, side = parse_view( view )
        long_edge *= math.exp( rng.uniform( math.log( 0.7 ), math.log( 1.4 ) ) )
        cx, cy = 0.5 + rng.uniform( -0.05, 0.05 ), 0.5 + rng.uniform( -0.05, 0.05 )
    scale = long_edge / longest
    w, h = img.width * scale, img.height * scale
    left, top = round( side / 2 - cx * w ), round( side / 2 - cy * h )
    if view.startswith( "window" ):
        left, top = window_offset( cx, w, side ), window_offset( cy, h, side )
    # Only the part of the photo on the canvas is resized
    x0, y0 = max( 0, -left ), max( 0, -top )
    x1, y1 = min( w, side - left ), min( h, side - top )
    part = img.resize( ( max( 1, round( x1 - x0 ) ), max( 1, round( y1 - y0 ) ) ), Image.BILINEAR,
                       box=( x0 / scale, y0 / scale,
                             min( img.width, x1 / scale ), min( img.height, y1 / scale ) ) )
    grey = rng.randint( 114, 127 )  # these scripts' and the app's
    canvas = Image.new( "RGB", ( side, side ), ( grey, grey, grey ) )
    canvas.paste( part, ( round( max( 0, left ) ), round( max( 0, top ) ) ) )
    x1, y1 = left + x * w, top + y * h
    x2, y2 = x1 + bw * w, y1 + bh * h
    if rng.random() < 0.5:
        canvas = canvas.transpose( Image.FLIP_LEFT_RIGHT )
        x1, x2 = side - x2, side - x1
    visible = ( max( 0, min( x2, side ) - max( x1, 0 ) ) *
                max( 0, min( y2, side ) - max( y1, 0 ) ) )
    label = None
    if visible >= MIN_VISIBLE * ( x2 - x1 ) * ( y2 - y1 ):
        label = [( x1 + x2 ) / 2 / side, ( y1 + y2 ) / 2 / side, ( x2 - x1 ) / side, ( y2 - y1 ) / side]
    return jitter_colour( np.asarray( canvas ), rng ), label


class Batches( torch.utils.data.Dataset ):
    """One item is one whole batch, all in the same view."""

    def __init__( self, samples, batch, epoch ):
        rng = random.Random( epoch )
        order = samples[:]
        rng.shuffle( order )
        self.batches = [order[i:i + batch] for i in range( 0, len( order ) - batch + 1, batch )]
        self.epoch = epoch

    def __len__( self ):
        return len( self.batches )

    def __getitem__( self, index ):
        rng = random.Random( self.epoch * 1_000_003 + index )
        view = TRAIN_VIEWS[index % len( TRAIN_VIEWS )]
        images, boxes, owners = [], [], []
        for i, ( path, box ) in enumerate( self.batches[index] ):
            image, label = draw( path, box, view, rng )
            images.append( image )
            if label:
                boxes.append( label )
                owners.append( i )
        return {
            "img": torch.from_numpy( np.stack( images ).transpose( 0, 3, 1, 2 ) ),
            "bboxes": torch.tensor( boxes, dtype=torch.float32 ).reshape( -1, 4 ),
            "cls": torch.zeros( len( boxes ), 1 ),
            "batch_idx": torch.tensor( owners, dtype=torch.float32 ),
        }


def build_model( weights: str, keep_class: int | None = None ):
    from ultralytics.nn.tasks import DetectionModel
    if weights == "deployed":
        from onnx_to_pt import onnx_to_pt
        weights = str( onnx_to_pt( REPO_ROOT / "ios/iNaturalistReactNative/subject_detector.onnx",
                                   Path( "/tmp/deployed_warmstart.pt" ) ) )
        # Trained as is: rebuilding it from its YAML could change the SPPF activation
        return torch.load( weights, weights_only=False )["model"].float()
    if Path( weights ).is_file():
        ckpt = torch.load( weights, weights_only=False )
    else:
        from ultralytics.nn.tasks import torch_safe_load
        from ultralytics.utils.downloads import attempt_download_asset
        ckpt, _ = torch_safe_load( attempt_download_asset( weights ) )
    source = ( ckpt.get( "ema" ) or ckpt["model"] ).float()
    if source.model[-1].nc == 1:
        return source
    model = DetectionModel( source.yaml, nc=1, verbose=False )
    ours, theirs = model.state_dict(), source.state_dict()
    if keep_class is not None:  # start the subject's output from one of theirs
        for k, v in theirs.items():
            if k in ours and ours[k].shape != v.shape:
                theirs[k] = v[keep_class:keep_class + 1]
    same = { k: v for k, v in theirs.items() if k in ours and ours[k].shape == v.shape }
    model.load_state_dict( same, strict=False )
    print( f"Transferred {len( same )}/{len( ours )} tensors from {weights}" )
    for name, module in model.named_modules():
        act = getattr( module, "act", None )
        if act is not None and type( act ) is not type( source.get_submodule( name ).act ):
            sys.exit( f"{name} rebuilt with a different activation" )
    return model


def as_float( out ):
    if torch.is_tensor( out ):
        return out.float()
    if isinstance( out, dict ):
        return { k: as_float( v ) for k, v in out.items() }
    return type( out )( as_float( v ) for v in out )


def main() -> None:
    ap = argparse.ArgumentParser( description=__doc__,
                                  formatter_class=argparse.RawDescriptionHelpFormatter )
    ap.add_argument( "out" )
    ap.add_argument( "--heldout-from-id", type=int, required=True )
    ap.add_argument( "--json", default=str( REPO_ROOT / "crop_training.json" ) )
    ap.add_argument( "--imports", default=None,
                     help="also train on import_crops_train.json, from pull_logs.py" )
    ap.add_argument( "--boxes", default=None, help="JSON of {path, box} to mix in" )
    ap.add_argument( "--boxes-per-epoch", default="12000", help="e.g. 14000,14000,7000,0" )
    ap.add_argument( "--weights", default="deployed" )
    ap.add_argument( "--keep-class", type=int, default=None,
                     help="of a model with several classes, the one to start from" )
    ap.add_argument( "--epochs", type=int, default=8 )
    ap.add_argument( "--batch", type=int, default=16 )
    ap.add_argument( "--lr", type=float, default=1e-4 )
    ap.add_argument( "--workers", type=int, default=2 )
    ap.add_argument( "--max-batches", type=int, default=0, help="stop early, to time it" )
    args = ap.parse_args()

    from ultralytics.cfg import get_cfg
    from ultralytics.utils.torch_utils import ModelEMA

    torch.manual_seed( 0 )
    out = Path( args.out )
    out.mkdir( parents=True, exist_ok=True )
    samples = load_samples( Path( args.json ), args.heldout_from_id,
                            Path( args.imports ) if args.imports else None )
    extra = json.loads( Path( args.boxes ).read_text() ) if args.boxes else []
    extra = [( e["path"], tuple( e["box"] ) ) for e in extra]
    random.Random( 0 ).shuffle( extra )
    counts = [int( n ) for n in args.boxes_per_epoch.split( "," )]
    steps = [len( epoch_samples( samples, extra, counts, e ) ) // args.batch for e in range( args.epochs )]
    print( f"{len( samples )} training images and {len( extra )} others, {steps} batches an epoch", flush=True )

    model = build_model( args.weights, args.keep_class ).to( memory_format=torch.channels_last )
    model.names = { 0: "item" }
    model.args = get_cfg()
    for name, p in model.named_parameters():
        p.requires_grad_( ".dfl" not in name )
    decay = [p for p in model.parameters() if p.requires_grad and p.ndim > 1]
    plain = [p for p in model.parameters() if p.requires_grad and p.ndim <= 1]
    opt = torch.optim.AdamW( [{ "params": decay, "weight_decay": 5e-4 },
                              { "params": plain, "weight_decay": 0.0 }],
                             lr=args.lr, betas=( 0.937, 0.999 ) )
    total, warmup = sum( steps ), steps[0] // 2

    def rate( step ):
        ramp = min( 1.0, ( step + 1 ) / warmup )
        return ramp * ( 0.05 + 0.95 * ( 1 + math.cos( math.pi * min( 1, step / total ) ) ) / 2 )

    ema, first = ModelEMA( model ), 0
    last = out / "last.pt"
    if last.is_file():
        saved = torch.load( last, weights_only=False )
        model.load_state_dict( saved["state"] )
        ema.ema.load_state_dict( saved["ema_state"] )
        ema.updates, first = saved["updates"], saved["epoch"] + 1
        opt.load_state_dict( saved["optimizer"] )
        print( f"Resuming at epoch {first}" )

    for epoch in range( first, args.epochs ):
        model.train()
        loader = torch.utils.data.DataLoader( Batches( epoch_samples( samples, extra, counts, epoch ), args.batch, epoch ), batch_size=None,
                                              num_workers=args.workers, prefetch_factor=6 )
        started, totals = time.time(), np.zeros( 3 )
        for i, batch in enumerate( loader ):
            for group in opt.param_groups:
                group["lr"] = args.lr * rate( sum( steps[:epoch] ) + i )
            img = batch["img"].float().div_( 255 ).to( memory_format=torch.channels_last )
            with torch.autocast( "cpu", dtype=torch.bfloat16 ):
                preds = model( img )
            loss, parts = model.loss( batch, as_float( preds ) )
            opt.zero_grad( set_to_none=True )
            loss.sum().backward()
            torch.nn.utils.clip_grad_norm_( decay + plain, 10.0 )
            opt.step()
            ema.update( model )
            totals += [float( v ) for v in parts.values()]
            if ( i + 1 ) % 100 == 0 or i + 1 == args.max_batches:
                print( f"epoch {epoch} {i + 1}/{steps[epoch]}  box/cls/dfl "
                       f"{np.round( totals / ( i + 1 ), 3 )}  "
                       f"{( time.time() - started ) / ( i + 1 ):.2f} s/batch", flush=True )
            if i + 1 == args.max_batches:
                return
        # Without the criterion, whose cached anchors don't belong in a checkpoint
        ema.ema.criterion = None
        torch.save( { "model": ema.ema, "epoch": epoch, "train_args": {} }, out / f"epoch{epoch}.pt" )
        partial = last.with_suffix( ".part" )
        torch.save( { "state": model.state_dict(), "ema_state": ema.ema.state_dict(),
                      "updates": ema.updates, "optimizer": opt.state_dict(), "epoch": epoch }, partial )
        partial.rename( last )
        print( f"saved epoch{epoch}.pt", flush=True )


if __name__ == "__main__":
    main()
