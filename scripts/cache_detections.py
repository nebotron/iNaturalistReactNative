#!/usr/bin/env python3
"""
Run a model over every cached crop-log image once and store the raw (post-NMS,
pre-gate) detections to an .npz.

Inference is the only slow part of tuning; everything downstream (gate, union,
padding, squaring) is arithmetic. Caching the boxes turns a 40-minute variant
sweep into a two-second one.

Usage:
    python3 scripts/cache_detections.py MODEL.onnx OUT.npz [crop_training.json]
                                        [--slice first:last]
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image as PILImage

sys.path.insert( 0, str( Path( __file__ ).parent ) )
from evaluate_subject_detector import resolve_image, get_image_size

REPO_ROOT = Path( __file__ ).parent.parent
CACHE_DIR = Path( "/tmp/inat_eval_cache" )

YOLO_CONF_THRESH = 0.05
YOLO_IOU_THRESH = 0.45
MAX_DETS = 16
# Where the detector looks, mirroring SubjectDetection.h. It runs on the whole
# photo twice (VIEWS), then on up to two windows aimed at the best and second
# best boxes those found, stopping once the best box is sure enough
# (WINDOW_BELOW). Boxes from every run are fused by weighted box fusion, so a box
# only one of n runs found keeps 1/n of its confidence.
#
# A view is named [o|h]<L><sq|t><S>: the photo, as is (o) or mirrored (h), drawn
# with its longer edge at L px and centred on a canvas that is either a fixed
# S×S square (sq) or tight (t): each side the drawn photo's side rounded up to a
# multiple of 32 and capped at S. L > S zooms in (the canvas clips the photo),
# L < S zooms out. The app uses fixed squares only, since ONNX Runtime keeps
# working buffers per input shape.
#   o914sq576  zoomed in 1/0.7×, the middle 576×576 of that (centre 63%)
#   o320sq384  zoomed out 2×, with a grey margin on a 384×384 square
VIEWS = ( "o914sq576", "o320sq384" )
# Each run's scores are multiplied by its weight before fusing: the zoom-in often
# sees only part of a large subject, and the first window sees it best.
VIEW_WEIGHTS = ( 0.5, 1.0 )
WINDOW_WEIGHTS = ( 1.5, 1.0 )
WINDOW_SIDE = 384
WINDOW_FILL = 0.6  # the box's longer side, of the window's
WINDOW_BELOW = ( 0.6, 0.4 )  # run each window only while the best box is less sure
FUSION_IOU = 0.55
# The winning box is then averaged again from only the boxes that overlap it this
# closely, so looser members help it win but don't blur its edges.
REFINE_IOU = 0.80

MAX_WINDOW_EDGE = 2048  # never enlarge a photo past this to fill a window


def window_offset( centre: float, drawn: float, side: int ) -> float:
    """Where the drawn photo starts on a window's canvas along one axis: `centre`
    in the middle, but without showing grey the photo could fill."""
    if drawn <= side:
        return ( side - drawn ) / 2
    return min( 0.0, max( side - drawn, side / 2 - centre * drawn ) )


_sess = None
_model_path = None


def _init( model_path: str ) -> None:
    global _sess, _model_path
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    _sess = ort.InferenceSession( model_path, opts )
    _model_path = model_path


def parse_view( name: str ):
    m = re.fullmatch( r"([oh])(\d+)(sq|t)(\d+)", name )
    if not m:
        raise ValueError( f"bad view name {name!r}" )
    return m.group( 1 ) == "h", int( m.group( 2 ) ), m.group( 3 ), int( m.group( 4 ) )


def view_canvas( name: str, w: int, h: int ):
    """(canvas W, canvas H, drawn w, drawn h) for a w×h photo."""
    _, L, mode, S = parse_view( name )
    s = L / max( w, h )
    dw, dh = w * s, h * s
    if mode == "sq":
        return S, S, dw, dh
    return ( min( S, 32 * math.ceil( dw / 32 - 1e-4 ) ),
             min( S, 32 * math.ceil( dh / 32 - 1e-4 ) ), dw, dh )


def view_cost( name: str, w: int, h: int ) -> float:
    """Compute relative to one 640×640 inference (conv FLOPs scale with pixels)."""
    cw, ch, _, _ = view_canvas( name, w, h )
    return cw * ch / ( 640.0 * 640.0 )


def _letterbox( img: PILImage.Image, name: str ):
    flip = parse_view( name )[0]
    w, h = img.size
    cw, ch, dw, dh = view_canvas( name, w, h )
    nw, nh = int( dw ), int( dh )
    if flip:
        img = img.transpose( PILImage.FLIP_LEFT_RIGHT )
    resized = img.resize( ( nw, nh ), PILImage.BILINEAR )
    pad_left = ( cw - nw ) // 2
    pad_top = ( ch - nh ) // 2
    canvas = PILImage.new( "RGB", ( cw, ch ), ( 114, 114, 114 ) )
    canvas.paste( resized, ( pad_left, pad_top ) )  # a negative offset clips a zoom-in
    return np.array( canvas ).astype( np.float32 ) / 255.0, pad_left, pad_top, nw / w


def _nms( boxes_xyxy: np.ndarray, scores: np.ndarray, iou_thresh: float ):
    order = np.argsort( scores )[::-1]
    kept = []
    while len( order ) > 0:
        i = order[0]
        kept.append( i )
        if len( order ) == 1:
            break
        x1 = np.maximum( boxes_xyxy[i, 0], boxes_xyxy[order[1:], 0] )
        y1 = np.maximum( boxes_xyxy[i, 1], boxes_xyxy[order[1:], 1] )
        x2 = np.minimum( boxes_xyxy[i, 2], boxes_xyxy[order[1:], 2] )
        y2 = np.minimum( boxes_xyxy[i, 3], boxes_xyxy[order[1:], 3] )
        inter = np.maximum( 0, x2 - x1 ) * np.maximum( 0, y2 - y1 )
        area_i = ( boxes_xyxy[i, 2] - boxes_xyxy[i, 0] ) * ( boxes_xyxy[i, 3] - boxes_xyxy[i, 1] )
        area_r = ( boxes_xyxy[order[1:], 2] - boxes_xyxy[order[1:], 0] ) * \
                 ( boxes_xyxy[order[1:], 3] - boxes_xyxy[order[1:], 1] )
        union = area_i + area_r - inter
        iou_arr = np.where( union > 0, inter / union, 0 )
        order = order[1:][iou_arr <= iou_thresh]
    return kept


def _detect( args ):
    idx, image_path, orig_w, orig_h = args
    try:
        img = PILImage.open( image_path ).convert( "RGB" )
    except Exception:
        return idx, np.zeros( ( 0, 5 ), dtype=np.float32 )
    return idx, _detect_image( img )


def _box_iou( a, b ) -> float:
    ix = max( 0.0, min( a[0] + a[2], b[0] + b[2] ) - max( a[0], b[0] ) )
    iy = max( 0.0, min( a[1] + a[3], b[1] + b[3] ) - max( a[1], b[1] ) )
    inter = ix * iy
    union = a[2] * a[3] + b[2] * b[3] - inter
    return inter / union if union > 0 else 0.0


def fuse_views( views: list ) -> np.ndarray:
    """Weighted box fusion: boxes taken in descending confidence join the first
    cluster whose fused box they overlap by FUSION_IOU; a cluster's box is the
    confidence-weighted mean of its members, its confidence their sum over the
    number of views. The best box is then re-averaged over the boxes that overlap
    it by REFINE_IOU. Returns (x, y, w, h, conf) rows, best first."""
    boxes = sorted( ( b for v in views for b in v ), key=lambda b: -b[4] )
    clusters = []  # [fused box (4,), weighted sum (4,), conf sum]
    for b in boxes:
        for c in clusters:
            if _box_iou( c[0], b ) >= FUSION_IOU:
                c[1] += b[:4] * b[4]
                c[2] += b[4]
                c[0] = c[1] / c[2]
                break
        else:
            clusters.append( [b[:4].astype( np.float64 ), b[:4] * b[4], float( b[4] )] )
    rows = [( *c[0], c[2] / len( views ) ) for c in clusters]
    rows.sort( key=lambda r: r[4], reverse=True )
    out = np.array( rows, dtype=np.float32 ).reshape( -1, 5 )
    if len( out ):
        close = np.array( [b for b in boxes if _box_iou( out[0], b ) >= REFINE_IOU] )
        if len( close ):
            out[0, :4] = np.average( close[:, :4], axis=0, weights=close[:, 4] )
    return out


def _detect_array( img_arr: np.ndarray, orig_w: int, orig_h: int ) -> np.ndarray:
    """_detect_image for an RGB array (orig_w, orig_h are its size)."""
    return _detect_image( PILImage.fromarray( img_arr ) )


def _detect_image( img: PILImage.Image ) -> np.ndarray:
    """What the app finds (x, y, w, h, conf), normalised, best first."""
    if os.environ.get( "SINGLE_VIEW" ):
        return detect_view( img, "o640sq640" )
    return detect_subject( img )[0]


def weighted( boxes: np.ndarray, weight: float ) -> np.ndarray:
    return boxes * np.array( [1, 1, 1, 1, weight], np.float32 )


def detect_subject( img: PILImage.Image, sess=None ):
    """Fused boxes, best first, and how many times the model ran."""
    runs = [detect_view( img, v, sess ) for v in VIEWS]
    # Aimed before the weights apply: the zoom-in is the best at finding small
    # subjects, if not at framing large ones
    aims = fuse_views( runs )[:len( WINDOW_BELOW )]
    runs = [weighted( r, k ) for r, k in zip( runs, VIEW_WEIGHTS )]
    fused = fuse_views( runs )
    for i, box in enumerate( aims ):
        if fused[0, 4] >= WINDOW_BELOW[i]:
            break
        window = detect_window( img, box, mirrored=i == 0, sess=sess )
        runs.append( weighted( window, WINDOW_WEIGHTS[i] ) )
        fused = fuse_views( runs )
    return fused, len( runs )


def detect_window( img: PILImage.Image, box, mirrored: bool, sess=None,
                   side: int = WINDOW_SIDE, fill: float = WINDOW_FILL ) -> np.ndarray:
    """detect_view for a side×side window centred on a box, drawn so the box's
    longer side fills `fill` of it."""
    w, h = img.size
    share = max( box[2] * w, box[3] * h ) / max( w, h )
    edge = min( MAX_WINDOW_EDGE, max( side, fill * side / max( share, 0.001 ) ) )
    scale = edge / max( w, h )
    dw, dh = w * scale, h * scale
    left = window_offset( box[0] + box[2] / 2, dw, side )
    top = window_offset( box[1] + box[3] / 2, dh, side )
    # Only the part of the photo on the canvas is resized
    x0, y0 = max( 0, -left ), max( 0, -top )
    x1, y1 = min( dw, side - left ), min( dh, side - top )
    part = img.resize( ( max( 1, round( x1 - x0 ) ), max( 1, round( y1 - y0 ) ) ), PILImage.BILINEAR,
                       box=( x0 / scale, y0 / scale, min( w, x1 / scale ), min( h, y1 / scale ) ) )
    canvas = PILImage.new( "RGB", ( side, side ), ( 114, 114, 114 ) )
    canvas.paste( part, ( round( max( 0, left ) ), round( max( 0, top ) ) ) )
    if mirrored:
        canvas = canvas.transpose( PILImage.FLIP_LEFT_RIGHT )
    out = _run( np.array( canvas ).astype( np.float32 ) / 255.0, sess )
    if mirrored:
        out[0] = side - out[0]
    return _decode( out, left, top, dw, dh )


def detect_view( img: PILImage.Image, name: str, sess=None ) -> np.ndarray:
    """One view's post-NMS boxes (x, y, w, h, conf) normalised to the unmirrored
    photo, best first."""
    lb, pad_left, pad_top, scale = _letterbox( img, name )
    rows = _decode( _run( lb, sess ), pad_left, pad_top, scale * img.width, scale * img.height )
    if parse_view( name )[0]:
        rows[:, 0] = 1.0 - rows[:, 0] - rows[:, 2]
    return rows


def _run( canvas: np.ndarray, sess=None ) -> np.ndarray:
    sess = sess or _sess
    return sess.run( None, { sess.get_inputs()[0].name: canvas.transpose( 2, 0, 1 )[None] } )[0][0]


def _decode( out: np.ndarray, left: float, top: float, width: float, height: float ) -> np.ndarray:
    """The model's output as boxes on a photo drawn at (left, top, width, height)."""
    out = out[:, out[4] >= YOLO_CONF_THRESH]
    if not out.shape[1]:
        return np.zeros( ( 0, 5 ), np.float32 )
    cx, cy, bw, bh, conf = out[:5]
    boxes = np.stack( [cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2], axis=1 )
    rows = []
    for i in _nms( boxes, conf, YOLO_IOU_THRESH )[:MAX_DETS]:
        # Trim to the photo: a zoomed-out view sees past its edges, and a
        # zoomed-in view's boxes can run off the canvas.
        x1, x2 = np.clip( ( boxes[i, [0, 2]] - left ) / width, 0.0, 1.0 )
        y1, y2 = np.clip( ( boxes[i, [1, 3]] - top ) / height, 0.0, 1.0 )
        rows.append( ( x1, y1, max( 0.01, x2 - x1 ), max( 0.01, y2 - y1 ), float( conf[i] ) ) )
    rows.sort( key=lambda r: r[4], reverse=True )
    return np.array( rows, np.float32 ).reshape( -1, 5 )


def load_entries( json_path: Path ):
    """Returns (truths, image_paths, sizes, urls) for every resolvable log entry,
    in the log's own chronological order."""
    raw = json.loads( json_path.read_text() )
    out = []
    for e in raw:
        if not isinstance( e, dict ):
            continue
        c = e.get( "crop", e )
        if not all( k in c for k in ( "x", "y", "w", "h" ) ):
            continue
        url = e.get( "url", "" )
        p = resolve_image( url, None, CACHE_DIR )
        if not p:
            continue
        w, h = get_image_size( p )
        if not w or not h:
            continue
        out.append( ( ( c["x"], c["y"], c["w"], c["h"] ), p, ( w, h ), url ) )
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument( "model" )
    ap.add_argument( "out" )
    ap.add_argument( "json", nargs="?", default=str( REPO_ROOT / "crop_training.json" ) )
    ap.add_argument( "--slice", default=None,
                     help="index range into the log, e.g. -1000: for the held-out tail" )
    args = ap.parse_args()

    model_path = str( Path( args.model ).resolve() )
    out_path = Path( args.out )

    entries = load_entries( Path( args.json ) )
    if args.slice:
        lo, _, hi = args.slice.partition( ":" )
        entries = entries[int( lo ) if lo else None:int( hi ) if hi else None]
    print( f"{len(entries)} resolvable entries", flush=True )

    tasks = [( i, str( p ), s[0], s[1] ) for i, ( _, p, s, _ ) in enumerate( entries )]
    results = [None] * len( tasks )
    with ProcessPoolExecutor( max_workers=4, initializer=_init, initargs=( model_path, ) ) as ex:
        for n, ( idx, dets ) in enumerate( ex.map( _detect, tasks, chunksize=16 ) ):
            results[idx] = dets
            if ( n + 1 ) % 500 == 0:
                print( f"  {n+1}/{len(tasks)}", flush=True )

    counts = np.array( [len( r ) for r in results], dtype=np.int32 )
    flat = np.concatenate( [r for r in results if len( r )] ) if counts.sum() else np.zeros( ( 0, 5 ), np.float32 )
    np.savez_compressed(
        out_path,
        counts=counts,
        dets=flat,
        truths=np.array( [e[0] for e in entries], dtype=np.float32 ),
        sizes=np.array( [e[2] for e in entries], dtype=np.int32 ),
        urls=np.array( [e[3] for e in entries] ),
        paths=np.array( [str( e[1] ) for e in entries] ),
    )
    print( f"Wrote {out_path} ({counts.sum()} detections over {len(counts)} images)" )


if __name__ == "__main__":
    main()
