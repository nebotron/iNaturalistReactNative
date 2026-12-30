#!/usr/bin/env python3
"""
Pull the crop log and brightness log from Firebase into the (gitignored)
crop_training.json and brightness_training.json files, and the crops made while
importing photos (src/sharedHelpers/importCropSamples.ts) into:

    import_crops.json           every one
    import_crops_heldout.json   about a fifth, never to be trained on
    import_crops_train.json     the rest, with no more accepted than corrected

Their photos go in the image cache the other scripts read. Those paths aren't
publicly readable, so this part needs FIREBASE_DB_SECRET (firebase_auth.py).

Reads the project's database by default; set CROP_LOG_FIREBASE_URL in .env or as
an environment variable to read another one.

Usage:
    python3 scripts/pull_logs.py
"""

from __future__ import annotations

import base64
import datetime
import hashlib
import json
import re
import urllib.error
import urllib.request
from pathlib import Path

REPO_ROOT = Path( __file__ ).parent.parent
CROP_LOG_PATH = REPO_ROOT / "crop_training.json"
BRIGHTNESS_LOG_PATH = REPO_ROOT / "brightness_training.json"


def fetch( base_url: str, path: str ) -> object:
    from firebase_auth import firebase_auth_query
    url = f"{base_url.rstrip('/')}/{path}{firebase_auth_query()}"
    req = urllib.request.Request( url, headers={ "User-Agent": "iNat-pull-logs/1.0" } )
    with urllib.request.urlopen( req, timeout=15 ) as r:
        return json.loads( r.read() )


def merge_by_url( existing: list, incoming: list ) -> list:
    by_url = { e["url"]: e for e in existing if "url" in e }
    for entry in incoming:
        if "url" in entry:
            by_url[entry["url"]] = entry
    return list( by_url.values() )


IMAGE_CACHE_DIR = Path( "/tmp/inat_eval_cache" )
# Firebase gives away 360 MB of downloads a day; stay under it
MAX_IMAGE_BYTES_PER_DAY = 300_000_000
HELD_OUT_PERCENT = 20

PHOTO_RE = re.compile( r"/photos/(\d+)/(\w+)\." )


def oldest_photo_first( entries: list ) -> list:
    """One entry per photo, in photo id order (ids rise with upload date).

    The database keys the log by URL, so it arrives sorted by host and then id,
    and its last N entries are not its newest ones. The tuning scripts hold out
    the end of this file as photos no shipped model can have trained on. A photo
    logged under several URLs keeps the large one, the key the app now saves
    under. Entries that aren't iNaturalist photos (device paths) come first.
    """
    others, by_id = [], {}
    for entry in entries:
        match = PHOTO_RE.search( entry["url"] )
        if not match or entry["url"].startswith( "file" ):
            others.append( entry )
            continue
        photo_id, size = int( match.group( 1 ) ), match.group( 2 )
        if photo_id not in by_id or size == "large" or "/large." not in by_id[photo_id]["url"]:
            by_id[photo_id] = entry
    return others + [by_id[i] for i in sorted( by_id )]


def pull_crop_log( base_url: str ) -> bool:
    print( "Fetching crop log …" )
    data = fetch( base_url, "crop_log.json" )
    if isinstance( data, dict ):
        # Url-keyed object (value carries the url): keep the values.
        incoming = [v for v in data.values() if isinstance( v, dict ) and "url" in v]
    elif isinstance( data, list ):
        incoming = [e for e in data if e]
    else:
        incoming = []
    print( f"  Got {len(incoming)} entries from Firebase." )

    existing: list = []
    if CROP_LOG_PATH.is_file():
        try:
            existing = json.loads( CROP_LOG_PATH.read_text() )
        except Exception:
            pass

    before = len( existing )
    merged = oldest_photo_first( merge_by_url( existing, incoming ) )
    CROP_LOG_PATH.write_text( json.dumps( merged, indent=2 ) + "\n" )
    print( f"  crop_training.json: {before} → {len(merged)} entries." )
    return len( merged ) != before


def pull_brightness_log( base_url: str ) -> bool:
    print( "Fetching brightness log …" )
    data = fetch( base_url, "brightness_log.json" )

    if isinstance( data, list ):
        incoming = [e for e in data if e and "url" in e]
    elif isinstance( data, dict ):
        incoming = []
        for key, val in data.items():
            if isinstance( val, dict ) and "url" in val:
                # Url-keyed object (value carries the url).
                incoming.append( { "url": val["url"], "brightness": val.get( "brightness" ) } )
            elif key.startswith( "http" ):
                # Legacy { url: brightness } object.
                incoming.append( { "url": key, "brightness": val } )
    else:
        incoming = []
    print( f"  Got {len(incoming)} entries from Firebase." )

    existing: list = []
    if BRIGHTNESS_LOG_PATH.is_file():
        try:
            existing = json.loads( BRIGHTNESS_LOG_PATH.read_text() )
        except Exception:
            pass

    before = len( existing )
    merged = merge_by_url( existing, incoming )
    BRIGHTNESS_LOG_PATH.write_text( json.dumps( merged, indent=2 ) + "\n" )
    print( f"  brightness_training.json: {before} → {len(merged)} entries." )
    return len( merged ) != before


def import_crop_group( label: dict ) -> str:
    """Photos taken within the same hour are often near copies of each other, so
    they're trained on or held out together."""
    taken_at = label.get( "takenAt" )
    return f"hour-{int( taken_at ) // 3600}" if taken_at else f"session-{label['session']}"


def is_held_out( group: str ) -> bool:
    """Depends on nothing else, so a photo held out once always is."""
    return int( hashlib.sha256( group.encode() ).hexdigest(), 16 ) % 100 < HELD_OUT_PERCENT


def import_crop_entries( labels: dict ) -> list:
    entries = []
    for sample_id, label in labels.items():
        # Firebase keys are only ever our uuids; anything else is junk
        if not re.fullmatch( r"[0-9a-f-]{36}", sample_id ) or "crop" not in label:
            continue
        group = import_crop_group( label )
        entries.append( {
            "url": f"import:{sample_id}",
            **{ k: label["crop"].get( k, 0 ) for k in ( "x", "y", "w", "h" ) },
            "kind": label["kind"],
            "group": group,
            "held_out": is_held_out( group ),
        } )
    return sorted( entries, key=lambda e: e["url"] )


def training_entries( entries: list ) -> list:
    """An accepted crop is the detector's own, so those never outnumber the rest."""
    train = [e for e in entries if not e["held_out"]]
    corrected = [e for e in train if e["kind"] == "corrected"]
    accepted = [e for e in train if e["kind"] == "accepted"]
    return corrected + accepted[:len( corrected )]


def pull_import_crops( base_url: str ) -> None:
    print( "Fetching import crops …" )
    try:
        labels = fetch( base_url, "import_crops.json" ) or {}
    except urllib.error.HTTPError as error:
        print( f"  Skipped: Firebase answered {error.code}. Is FIREBASE_DB_SECRET set?" )
        return
    IMAGE_CACHE_DIR.mkdir( parents=True, exist_ok=True )
    ledger = IMAGE_CACHE_DIR / f"import-bytes-{datetime.datetime.now( datetime.timezone.utc ):%Y-%m-%d}"
    used = int( ledger.read_text() ) if ledger.is_file() else 0
    entries, waiting = [], 0
    for entry in import_crop_entries( labels ):
        sample_id = entry["url"].partition( ":" )[2]
        dest = IMAGE_CACHE_DIR / f"import-{sample_id}.jpg"
        if not dest.is_file():
            if used >= MAX_IMAGE_BYTES_PER_DAY:
                waiting += 1
                continue
            encoded = ( fetch( base_url, f"import_crop_images/{sample_id}.json" ) or {} ).get( "imageBase64" )
            if not encoded:
                continue
            used += len( encoded )
            ledger.write_text( str( used ) )
            partial = dest.with_suffix( ".part" )
            partial.write_bytes( base64.b64decode( encoded ) )
            partial.rename( dest )
        entries.append( entry )

    held_out = [e for e in entries if e["held_out"]]
    train = training_entries( entries )
    for name, subset in ( ( "", entries ), ( "_heldout", held_out ), ( "_train", train ) ):
        ( REPO_ROOT / f"import_crops{name}.json" ).write_text( json.dumps( subset, indent=2 ) + "\n" )
    corrected = sum( e["kind"] == "corrected" for e in entries )
    print( f"  {len( entries )} import crops ({corrected} corrected): "
           f"{len( train )} to train on, {len( held_out )} held out." )
    if waiting:
        print( f"  {waiting} more are past today's download limit; run again tomorrow." )


def main() -> None:
    from firebase_auth import firebase_base_url, load_env
    load_env()
    base_url = firebase_base_url()

    changed = pull_crop_log( base_url )
    changed = pull_brightness_log( base_url ) or changed
    pull_import_crops( base_url )

    if not changed:
        print( "No new crop or brightness log entries." )


if __name__ == "__main__":
    main()
