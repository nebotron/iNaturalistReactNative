#!/usr/bin/env python3
"""
What is holding memory, from the heap profiles the app logs
(ios/iNaturalistReactNative/HeapProfiler.h, src/sharedHelpers/heapProfile.ts):

  js_heap_profile      Hermes heap sampling: JS objects still alive at the end
                       of a sampling window, by the JS stack that allocated them
  native_heap_profile  malloc sampling: native allocations still alive, by
                       native stack ("window": during a JS window, "all":
                       everything; builds before Dec 29 also sent "jump": since
                       the live estimate's low point)

Each carries folded stacks (root first, ";"-separated, estimated live KB last).
JS positions (main.jsbundle:line:col) are named through the build's source map
and app frames (iNaturalistReactNative+0xOFF) through its symbol table, both
in the symbols-<build> artifact; --fetch-symbols downloads it with gh.

Usage:
    python3 scripts/heap_profile.py                       # list the reports
    python3 scripts/heap_profile.py --kind js --top 30    # heaviest frames
    python3 scripts/heap_profile.py --kind native --scope all --svg out.svg
    python3 scripts/heap_profile.py --report 3 --folded out.folded
    python3 scripts/heap_profile.py --file log.json       # an app_log.py --dump file

Filters (--kind, --build, --scope, --screen, --since, --report) choose which
reports are added up for --top, --folded and --svg.
"""

from __future__ import annotations

import argparse
import html
import json
import re
import subprocess
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

sys.path.insert( 0, str( Path( __file__ ).parent ) )

from symbolicate import (  # noqa: E402
    JsSourceMap, Symbols, find_js_source_map, find_symbols,
)

MESSAGES = { "js": "js_heap_profile", "native": "native_heap_profile" }
DEFAULT_SYMBOLS = Path( __file__ ).parent / ".symbols"
JS_FRAME = re.compile( r"^(.*) \((?:[^():]*:)?(\d+):(\d+)\)$" )
APP_FRAME = re.compile( r"^iNaturalistReactNative\+0x([0-9a-f]+)$" )


def load_entries( dump: Path | None ) -> list[dict]:
    if dump:
        entries = json.loads( dump.read_text() )
        return entries if isinstance( entries, list ) else list( entries.values() )
    from app_log import fetch_entries
    from firebase_auth import firebase_base_url, load_env
    load_env()
    return fetch_entries( firebase_base_url(), None )


def build_of( entry: dict ) -> str:
    return entry.get( "appBuild" ) or re.sub( r"^build-", "", str( entry.get( "commit", "" ) ) )


def kind_of( entry: dict ) -> str:
    return "js" if entry.get( "message" ) == MESSAGES["js"] else "native"


def fetch_symbols( build: str, directory: Path ) -> None:
    """Downloads symbols-<build> with gh into directory, if it's still kept."""
    if find_js_source_map( directory, build ) and find_symbols( directory, build ):
        return
    remote = subprocess.run( ["git", "remote", "get-url", "origin"], capture_output=True,
                             text=True ).stdout.strip()
    match = re.search( r"github\.com[:/]([^/]+/[^/.]+)", remote )
    if not match:
        return
    repo = match.group( 1 )
    listing = subprocess.run(
        ["gh", "api", f"repos/{repo}/actions/artifacts?name=symbols-{build}&per_page=5"],
        capture_output=True, text=True,
    )
    artifacts = json.loads( listing.stdout or "{}" ).get( "artifacts", [] )
    artifact = next( ( a for a in artifacts if not a.get( "expired" ) ), None )
    if not artifact:
        print( f"  (no symbols-{build} artifact)", file=sys.stderr )
        return
    directory.mkdir( parents=True, exist_ok=True )
    archive = directory / f"symbols-{build}.zip"
    with open( archive, "wb" ) as out:
        subprocess.run( ["gh", "api", f"repos/{repo}/actions/artifacts/{artifact['id']}/zip"],
                        stdout=out, check=True )
    with zipfile.ZipFile( archive ) as z:
        z.extractall( directory )
    archive.unlink()


class Namer:
    """Names a build's frames, caching each build's maps."""

    def __init__( self, directory: Path ):
        self.directory = directory
        self.maps: dict[str, JsSourceMap | None] = {}
        self.symbols: dict[str, Symbols | None] = {}

    def frame( self, build: str, frame: str ) -> str:
        js = JS_FRAME.match( frame )
        if js:
            if build not in self.maps:
                self.maps[build] = find_js_source_map( self.directory, build )
            source_map = self.maps[build]
            where = source_map and source_map.lookup( int( js.group( 2 ) ), int( js.group( 3 ) ) )
            if where:
                # Line only, so a function's allocations add up across columns
                return f"{js.group( 1 )} ({where.rsplit( ':', 1 )[0]})"
            return frame
        app = APP_FRAME.match( frame )
        if app:
            if build not in self.symbols:
                self.symbols[build] = find_symbols( self.directory, build )
            symbols = self.symbols[build]
            found = symbols and symbols.function( int( app.group( 1 ), 16 ) )
            return found[0] if found else frame
        # "libfoo.dylib`symbol+12": the function, not the offset into it
        return re.sub( r"\+\d+$", "", frame )


def folded_stacks( entries: list[dict], namer: Namer ) -> dict[tuple[str, ...], float]:
    """Each named stack's live KB, averaged over the reports, so reports of
    different lengths count alike."""
    totals: dict[tuple[str, ...], float] = defaultdict( float )
    for entry in entries:
        build = build_of( entry )
        for line in str( entry.get( "folded", "" ) ).splitlines():
            stack, _, kb = line.rpartition( " " )
            if not stack or not kb.isdigit():
                continue
            frames = tuple( namer.frame( build, f ) for f in stack.split( ";" ) )
            totals[frames] += int( kb ) / len( entries )
    return totals


def print_top( stacks: dict[tuple[str, ...], float], limit: int ) -> None:
    total = sum( stacks.values() ) or 1
    self_kb: dict[str, float] = defaultdict( float )
    inclusive_kb: dict[str, float] = defaultdict( float )
    for frames, kb in stacks.items():
        self_kb[frames[-1]] += kb
        for frame in set( frames ):
            inclusive_kb[frame] += kb
    for title, counts in ( ( "Allocated here (self)", self_kb ),
                           ( "Allocated under (inclusive)", inclusive_kb ) ):
        print( f"\n{title}, MB of {total / 1024:.0f} MB live (mean per report):" )
        for frame, kb in sorted( counts.items(), key=lambda item: -item[1] )[:limit]:
            print( f"  {kb / 1024:8.1f} {100 * kb / total:5.1f}%  {frame}" )
    print( "\nHeaviest stacks (leaf first):" )
    for frames, kb in sorted( stacks.items(), key=lambda item: -item[1] )[:min( limit, 10 )]:
        print( f"  [{kb / 1024:.1f} MB, {100 * kb / total:.1f}%]" )
        for frame in list( reversed( frames ) )[:25]:
            print( f"      {frame}" )


def write_svg( stacks: dict[tuple[str, ...], float], path: Path, title: str ) -> None:
    """An icicle flame graph, root at the top; hover a frame for its size."""
    tree: dict = { "kb": 0.0, "children": {} }
    for frames, kb in stacks.items():
        node = tree
        node["kb"] += kb
        for frame in frames:
            node = node["children"].setdefault( frame, { "kb": 0.0, "children": {} } )
            node["kb"] += kb
    width, row = 1600, 17
    total = tree["kb"] or 1
    rects: list[str] = []
    depth_max = 0

    def color( name: str ) -> str:
        h = sum( ord( c ) for c in name ) % 60
        return f"hsl({h + 10},80%,{60 + h % 15}%)"

    def draw( node: dict, x: float, depth: int ) -> None:
        nonlocal depth_max
        for name, child in sorted( node["children"].items(), key=lambda item: -item[1]["kb"] ):
            w = width * child["kb"] / total
            if w < 0.5:
                continue
            depth_max = max( depth_max, depth )
            y = 30 + depth * row
            label = html.escape( name )
            tip = f"{label} — {child['kb'] / 1024:.1f} MB ({100 * child['kb'] / total:.1f}%)"
            text = ""
            if w > 40:
                chars = int( w / 6.5 )
                shown = name if len( name ) <= chars else name[:max( chars - 2, 1 )] + ".."
                text = ( f'<text x="{x + 3:.1f}" y="{y + 12}" font-size="11" '
                         f'font-family="Menlo,monospace">{html.escape( shown )}</text>' )
            rects.append(
                f'<g><title>{tip}</title><rect x="{x:.1f}" y="{y}" width="{w:.1f}" '
                f'height="{row - 1}" fill="{color( name )}" rx="2"/>{text}</g>'
            )
            draw( child, x, depth + 1 )
            x += w

    draw( tree, 0, 0 )
    height = 40 + ( depth_max + 1 ) * row
    path.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}">'
        f'<rect width="100%" height="100%" fill="white"/>'
        f'<text x="4" y="18" font-size="14" font-family="sans-serif">{html.escape( title )}'
        f" — {total / 1024:.0f} MB live (mean per report)</text>"
        + "".join( rects ) + "</svg>"
    )


def main() -> None:
    parser = argparse.ArgumentParser( description=__doc__,
                                      formatter_class=argparse.RawDescriptionHelpFormatter )
    parser.add_argument( "--file", type=Path, help="an app_log.py --dump file" )
    parser.add_argument( "--kind", choices=["js", "native"] )
    parser.add_argument( "--build", help="build number or commit prefix" )
    parser.add_argument( "--scope", help="native report scope: window or all" )
    parser.add_argument( "--screen", help="regex on the screen or trail" )
    parser.add_argument( "--since", help="ISO timestamp prefix, e.g. 2026-12-03" )
    parser.add_argument( "--report", type=int, action="append",
                         help="only these reports, by number in the listing" )
    parser.add_argument( "--top", type=int, help="print the heaviest frames and stacks" )
    parser.add_argument( "--folded", type=Path, help="write named folded stacks here" )
    parser.add_argument( "--svg", type=Path, help="write a flame graph here" )
    parser.add_argument( "--symbols", type=Path, default=DEFAULT_SYMBOLS )
    parser.add_argument( "--fetch-symbols", action="store_true",
                         help="download missing symbols-<build> artifacts with gh" )
    args = parser.parse_args()

    entries = [e for e in load_entries( args.file ) if e.get( "message" ) in MESSAGES.values()]
    entries.sort( key=lambda e: e.get( "timestamp", "" ) )
    print( f"{len( entries )} heap profiles" )
    for number, e in enumerate( entries ):
        print( f"  {number:3d}  {e.get( 'timestamp', '' )[:19]}  {build_of( e ):18s} "
               f"{kind_of( e ):6s} {str( e.get( 'scope', e.get( 'reason', '' ) ) ):10s} "
               f"live {e.get( 'liveMB', '?' )} MB"
               + ( f", reported {e['reportedMB']} MB" if "reportedMB" in e else "" )
               + f", footprint {e.get( 'footprintMB', '?' )} MB"
               + ( f", window {e['windowSec']}s" if "windowSec" in e else "" )
               + f"  {e.get( 'screen', '' )}"
               + ( f"  ERROR {e['error']}" if e.get( "error" ) else "" ) )

    chosen = [
        e for number, e in enumerate( entries )
        if ( not args.report or number in args.report )
        and ( not args.kind or kind_of( e ) == args.kind )
        and ( not args.build or args.build in build_of( e ) )
        and ( not args.scope or e.get( "scope" ) == args.scope )
        and ( not args.screen or re.search( args.screen, f"{e.get( 'screen' )} {e.get( 'trail' )}" ) )
        and ( not args.since or e.get( "timestamp", "" ) >= args.since )
        and e.get( "folded" )
    ]
    if not ( args.top or args.folded or args.svg ):
        return
    kinds = { kind_of( e ) for e in chosen }
    if len( kinds ) > 1:
        sys.exit( "Choose --kind js or --kind native: their stacks don't add up together" )
    if not chosen:
        sys.exit( "No reports with stacks match" )
    if args.fetch_symbols:
        for build in sorted( { build_of( e ) for e in chosen } ):
            fetch_symbols( build, args.symbols )
    stacks = folded_stacks( chosen, Namer( args.symbols ) )
    print( f"\n{len( chosen )} {kinds.pop()} reports added up" )
    if args.top:
        print_top( stacks, args.top )
    if args.folded:
        args.folded.write_text( "".join(
            f"{';'.join( frames )} {round( kb )}\n"
            for frames, kb in sorted( stacks.items(), key=lambda item: -item[1] )
        ) )
        print( f"Wrote {args.folded}" )
    if args.svg:
        write_svg( stacks, args.svg, f"{len( chosen )} heap profile(s)" )
        print( f"Wrote {args.svg}" )


if __name__ == "__main__":
    main()
