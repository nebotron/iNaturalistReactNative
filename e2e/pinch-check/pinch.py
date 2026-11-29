"""Pinches the photo at the middle of the iOS Simulator's screen while
recording it, then reports how much of the photo went black in any frame.

Simulator.app turns an Option-drag into a two-finger pinch mirrored about the
middle of the screen, which is a real multitouch gesture to the app.

  python3 pinch.py UDID OUT_DIR [--pinches N]

Writes OUT_DIR/pinch-N.mp4, frames around the darkest moment, a contact
sheet, and report.json; exits 1 if a frame flashed black.
"""
import argparse
import json
import os
import signal
import subprocess
import sys
import time

import imageio_ffmpeg
import numpy as np
from PIL import Image
import Quartz

# Device size in points (iPhone 17 Pro Max) and the photo's band: the
# full-width Group Photos cell covers the middle of the screen
DEVICE_W, DEVICE_H = 440, 956
BAND_PTS = 40
DARK_LUMA = 24


def simulator_window():
    windows = Quartz.CGWindowListCopyWindowInfo(
        Quartz.kCGWindowListOptionOnScreenOnly, Quartz.kCGNullWindowID )
    best = None
    for w in windows:
        if w.get( "kCGWindowOwnerName" ) != "Simulator" or w.get( "kCGWindowLayer" ) != 0:
            continue
        b = w["kCGWindowBounds"]
        if best is None or b["Width"] * b["Height"] > best["Width"] * best["Height"]:
            best = b
    if best is None:
        sys.exit( "No Simulator window on screen" )
    return best


def post_mouse( kind, x, y, flags ):
    event = Quartz.CGEventCreateMouseEvent( None, kind, ( x, y ), Quartz.kCGMouseButtonLeft )
    Quartz.CGEventSetFlags( event, flags )
    Quartz.CGEventPost( Quartz.kCGHIDEventTap, event )


def post_option( down ):
    event = Quartz.CGEventCreateKeyboardEvent( None, 58, down )
    Quartz.CGEventSetFlags( event, Quartz.kCGEventFlagMaskAlternate if down else 0 )
    Quartz.CGEventPost( Quartz.kCGHIDEventTap, event )


def pinch( window, start_pts, end_pts, steps=40 ):
    # Content below the title bar is the device's screen, scaled to fit
    title = window["Height"] - window["Width"] * DEVICE_H / DEVICE_W
    scale = window["Width"] / DEVICE_W
    cx = window["X"] + window["Width"] / 2
    cy = window["Y"] + title + ( window["Height"] - title ) / 2
    alt = Quartz.kCGEventFlagMaskAlternate
    subprocess.run( ["osascript", "-e", 'tell application "Simulator" to activate'], check=False )
    time.sleep( 0.5 )
    post_option( True )
    time.sleep( 0.2 )
    x0 = cx + start_pts * scale
    post_mouse( Quartz.kCGEventMouseMoved, x0, cy, alt )
    time.sleep( 0.2 )
    post_mouse( Quartz.kCGEventLeftMouseDown, x0, cy, alt )
    for i in range( 1, steps + 1 ):
        x = cx + ( start_pts + ( end_pts - start_pts ) * i / steps ) * scale
        post_mouse( Quartz.kCGEventLeftMouseDragged, x, cy, alt )
        time.sleep( 0.015 )
    time.sleep( 0.1 )
    post_mouse( Quartz.kCGEventLeftMouseUp, cx + end_pts * scale, cy, alt )
    time.sleep( 0.1 )
    post_option( False )


def frames( path ):
    reader = imageio_ffmpeg.read_frames( path, pix_fmt="rgb24" )
    meta = next( reader )
    w, h = meta["size"]
    for raw in reader:
        yield np.frombuffer( raw, dtype=np.uint8 ).reshape( h, w, 3 )


def dark_fraction( frame ):
    h, w, _ = frame.shape
    mid = h // 2
    band = int( BAND_PTS * h / DEVICE_H )
    region = frame[mid - band:mid + band].astype( np.float32 )
    luma = 0.299 * region[..., 0] + 0.587 * region[..., 1] + 0.114 * region[..., 2]
    return float( ( luma < DARK_LUMA ).mean( ) )


def main( ):
    parser = argparse.ArgumentParser( )
    parser.add_argument( "udid" )
    parser.add_argument( "out" )
    parser.add_argument( "--pinches", type=int, default=2 )
    args = parser.parse_args( )
    os.makedirs( args.out, exist_ok=True )
    print( "Accessibility trusted:", Quartz.AXIsProcessTrusted( ) if hasattr( Quartz, "AXIsProcessTrusted" ) else "unknown" )
    window = simulator_window( )
    print( "Simulator window", dict( window ) )

    report = {"pinches": []}
    flashed = False
    # Each pinch zooms in further, and its crop renames the photo's file
    gestures = [( 30, 110 ), ( 40, 120 ), ( 40, 120 )]
    for n in range( args.pinches ):
        video = os.path.join( args.out, f"pinch-{n + 1}.mp4" )
        recorder = subprocess.Popen( ["xcrun", "simctl", "io", args.udid, "recordVideo",
                                      "--codec=h264", "--force", video] )
        time.sleep( 2 )
        pinch( window, *gestures[n % len( gestures )] )
        # The crop is written and the photo renamed after the fingers lift
        time.sleep( 6 )
        recorder.send_signal( signal.SIGINT )
        recorder.wait( timeout=30 )

        darks = []
        kept = []
        for i, frame in enumerate( frames( video ) ):
            darks.append( dark_fraction( frame ) )
            kept.append( Image.fromarray( frame ).reduce( 6 ) )
        if not darks:
            sys.exit( f"{video} has no frames" )
        baseline = darks[0]
        peak = int( np.argmax( darks ) )
        first = np.asarray( kept[0], dtype=np.float32 )
        last = np.asarray( kept[-1], dtype=np.float32 )
        changed = float( np.abs( first - last ).mean( ) )
        result = {
            "video": os.path.basename( video ),
            "frames": len( darks ),
            "baseline_dark": round( baseline, 3 ),
            "peak_dark": round( darks[peak], 3 ),
            "peak_frame": peak,
            "first_to_last_change": round( changed, 2 ),
            "dark_by_frame": [round( d, 3 ) for d in darks],
        }
        # A flash: most of the photo's band goes black that wasn't before
        result["flashed"] = darks[peak] - baseline > 0.5
        flashed = flashed or result["flashed"]
        report["pinches"].append( result )
        print( json.dumps( {k: v for k, v in result.items( ) if k != "dark_by_frame"} ) )

        for i in range( max( 0, peak - 2 ), min( len( kept ), peak + 3 ) ):
            kept[i].save( os.path.join( args.out, f"pinch-{n + 1}-frame-{i:03d}.png" ) )
        # Contact sheet of every frame, eight across
        tw, th = kept[0].size
        cols = 8
        rows = ( len( kept ) + cols - 1 ) // cols
        sheet = Image.new( "RGB", ( cols * tw, rows * th ), "white" )
        for i, im in enumerate( kept ):
            sheet.paste( im, ( ( i % cols ) * tw, ( i // cols ) * th ) )
        sheet.save( os.path.join( args.out, f"pinch-{n + 1}-sheet.jpg" ), quality=80 )
        time.sleep( 1 )

    report["flashed"] = flashed
    with open( os.path.join( args.out, "report.json" ), "w" ) as f:
        json.dump( report, f, indent=2 )
    print( "FLASHED" if flashed else "No black flash" )
    sys.exit( 1 if flashed else 0 )


if __name__ == "__main__":
    main( )
