#!/usr/bin/env python3
"""
Pull the crop log and brightness log from Firebase into the (gitignored)
crop_training.json and brightness_training.json files.

Reads the project's database by default; set CROP_LOG_FIREBASE_URL in .env or as
an environment variable to read another one.

Usage:
    python3 scripts/pull_logs.py
"""

from __future__ import annotations

import json
import re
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


def main() -> None:
    from firebase_auth import firebase_base_url, load_env
    load_env()
    base_url = firebase_base_url()

    changed = pull_crop_log( base_url )
    changed = pull_brightness_log( base_url ) or changed

    if not changed:
        print( "No new entries." )


if __name__ == "__main__":
    main()
