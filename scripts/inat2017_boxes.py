#!/usr/bin/env python3
"""
Make a box data set for train_on_views.py --boxes out of iNaturalist's 2017
competition set: photos of one animal each, with hand-drawn boxes.

Picks up to --per-species photos of each of 2,854 species, plus up to
--small-per-species more whose animal is under 15% of the frame, and streams the
199 GB archive, keeping only those (about 20 minutes, 6 GB). The boxes are
redrawn as the crop log's are: squares 1.09x the animal's longer side, clipped to
the photo. Then one cheap view of the shipped model finds the photos it frames
badly (IoU < 0.6), and the set is all of those with as many others.

On its own this set made the detector worse on large subjects: it has no plants
or whole scenes. See the iNat 2017 session in .claude/skills/tune/SKILL.md;
--max-size 0.35 keeps only the small subjects it helped.

Usage:
    python3 scripts/inat2017_boxes.py OUT.json [--dir /tmp/inat17] [--max-size 1]
        [--archive-gb N]    stop after N GB; species come in random order
"""

from __future__ import annotations

import argparse
import collections
import io
import json
import random
import subprocess
import sys
import tarfile
import time
import zipfile
import zlib
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert( 0, str( Path( __file__ ).parent ) )
import cache_detections as cd
from sweep_crop import score

BASE = "https://ml-inat-competition-datasets.s3.amazonaws.com/2017/"
ARCHIVE_BYTES = 198765436676
CHUNK = 32 << 20
AHEAD = 6  # parallel range requests
MODEL = Path( __file__ ).parent.parent / "ios/iNaturalistReactNative/subject_detector.onnx"
MARGIN = 1.09  # the shipped model's crops over these boxes, median of 6,451
SMALL = 0.15
WELL_FRAMED = 0.6


def fetch( index: int ) -> bytes:
    first = index * CHUNK
    last = min( ARCHIVE_BYTES, first + CHUNK ) - 1
    for attempt in range( 8 ):
        got = subprocess.run( ["curl", "-sf", "-m", "120", "-r", f"{first}-{last}",
                               BASE + "train_val_images.tar.gz"], capture_output=True ).stdout
        if len( got ) == last - first + 1:
            return got
        time.sleep( 2 * ( attempt + 1 ) )
    raise IOError( f"could not fetch bytes {first}-{last}" )


class Archive( io.RawIOBase ):
    """The unzipped archive as a stream, its parts downloaded in parallel."""

    def __init__( self, chunks: int ):
        self.pool, self.queue = ThreadPoolExecutor( AHEAD ), collections.deque()
        self.next, self.chunks = 0, chunks
        self.unzip, self.buffer = zlib.decompressobj( 31 ), memoryview( b"" )

    def read( self, size: int ) -> bytes:
        out = []
        while size > 0:
            if not len( self.buffer ):
                while len( self.queue ) < AHEAD and self.next < self.chunks:
                    self.queue.append( self.pool.submit( fetch, self.next ) )
                    self.next += 1
                if not self.queue:
                    break
                self.buffer = memoryview( self.unzip.decompress( self.queue.popleft().result() ) )
                continue
            part = self.buffer[:size]
            out.append( bytes( part ) )
            self.buffer = self.buffer[len( part ):]
            size -= len( part )
        return b"".join( out )


def choose( folder: Path, per_species: int, small_per_species: int, max_size: float ) -> dict:
    """{file name in the archive: box as fractions of the photo}"""
    zipped = folder / "train_2017_bboxes.zip"
    if not zipped.is_file():
        subprocess.run( ["curl", "-sf", "-o", str( zipped ), BASE + zipped.name], check=True )
    with zipfile.ZipFile( zipped ) as z:
        data = json.loads( z.read( "train_2017_bboxes.json" ) )
    images = { i["id"]: i for i in data["images"] }
    boxes, species = collections.defaultdict( list ), collections.defaultdict( list )
    for a in data["annotations"]:
        boxes[a["image_id"]].append( a )
    for image_id, found in boxes.items():
        if len( found ) != 1:
            continue
        w, h = images[image_id]["width"], images[image_id]["height"]
        x, y, bw, bh = found[0]["bbox"]
        x1, y1, x2, y2 = max( 0, x ), max( 0, y ), min( w, x + bw ), min( h, y + bh )
        size = max( x2 - x1, y2 - y1 ) / max( w, h )
        if min( x2 - x1, y2 - y1 ) < 4 or size > max_size:
            continue
        species[found[0]["category_id"]].append(
            ( images[image_id]["file_name"], ( x1 / w, y1 / h, ( x2 - x1 ) / w, ( y2 - y1 ) / h ), size ) )
    chosen = {}
    for photos in species.values():
        random.shuffle( photos )
        small = [p for p in photos[per_species:] if p[2] < SMALL][:small_per_species]
        chosen.update( { name: box for name, box, _ in photos[:per_species] + small } )
    return chosen


def download( chosen: dict, folder: Path, chunks: int ) -> None:
    started, kept = time.time(), 0
    try:
        with tarfile.open( fileobj=Archive( chunks ), mode="r|", bufsize=1 << 20 ) as tar:
            for member in tar:
                if member.name in chosen:
                    # Only its base name, so the archive can't choose where it lands
                    ( folder / Path( member.name ).name ).write_bytes( tar.extractfile( member ).read() )
                    kept += 1
                    if kept % 2000 == 0:
                        print( f"  {kept}/{len( chosen )} photos, {time.time() - started:.0f} s", flush=True )
    except ( tarfile.ReadError, EOFError ):
        if chunks * CHUNK >= ARCHIVE_BYTES:
            raise  # expected only when stopping early


def as_crop( box, w: int, h: int ) -> list:
    """The square a person would crop around a tight box, clipped to the photo."""
    x, y, bw, bh = box
    side = MARGIN * max( bw * w, bh * h )
    edges = []
    for centre, length in ( ( ( x + bw / 2 ) * w, w ), ( ( y + bh / 2 ) * h, h ) ):
        start = min( max( centre - side / 2, 0 ), length - side ) if side <= length else ( length - side ) / 2
        edges.append( ( max( 0, start ) / length, min( length, start + side ) / length ) )
    ( x1, x2 ), ( y1, y2 ) = edges
    return [x1, y1, x2 - x1, y2 - y1]


def look( path: str ):
    img = Image.open( path ).convert( "RGB" )
    found = cd.detect_view( img, "o384sq384" )
    return img.size, found[0, :4].tolist() if len( found ) else [0, 0, 1, 1]


def main() -> None:
    ap = argparse.ArgumentParser( description=__doc__,
                                  formatter_class=argparse.RawDescriptionHelpFormatter )
    ap.add_argument( "out" )
    ap.add_argument( "--dir", default="/tmp/inat17" )
    ap.add_argument( "--per-species", type=int, default=11 )
    ap.add_argument( "--small-per-species", type=int, default=5 )
    ap.add_argument( "--max-size", type=float, default=1.0, help="largest animal, of the longer edge" )
    ap.add_argument( "--archive-gb", type=float, default=ARCHIVE_BYTES / 1e9 )
    args = ap.parse_args()

    random.seed( 0 )
    folder = Path( args.dir )
    photos = folder / "images"
    photos.mkdir( parents=True, exist_ok=True )
    chosen = choose( folder, args.per_species, args.small_per_species, args.max_size )
    print( f"{len( chosen )} photos chosen", flush=True )
    if any( not ( photos / Path( n ).name ).is_file() for n in chosen ):
        download( chosen, photos, -( -min( int( args.archive_gb * 1e9 ), ARCHIVE_BYTES ) // CHUNK ) )
    kept = [( str( photos / Path( n ).name ), box ) for n, box in chosen.items()
            if ( photos / Path( n ).name ).is_file()]
    if not kept:
        sys.exit( "None of the chosen photos were downloaded." )

    with ProcessPoolExecutor( 4, initializer=cd._init, initargs=( str( MODEL ), ) ) as ex:
        seen = list( ex.map( look, [p for p, _ in kept], chunksize=32 ) )
    sizes = np.array( [s for s, _ in seen] )
    crops = np.array( [as_crop( box, *size ) for ( _, box ), size in zip( kept, sizes )] )
    iou = score( np.array( [b for _, b in seen], float ), crops, sizes )[0]
    hard = np.flatnonzero( iou < WELL_FRAMED ).tolist()
    easy = np.flatnonzero( iou >= WELL_FRAMED ).tolist()
    random.shuffle( easy )
    picked = hard + easy[:len( hard )]
    Path( args.out ).write_text( json.dumps( [{ "path": kept[i][0], "box": crops[i].tolist() } for i in picked] ) )
    print( f"{len( kept )} photos, {len( hard )} framed badly; wrote {len( picked )} to {args.out}" )


if __name__ == "__main__":
    main()
