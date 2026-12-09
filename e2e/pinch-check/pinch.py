"""Pinches the photo at the middle of the iOS Simulator's screen while
recording it, then reports whether the photo blanked in any frame.

Simulator.app turns an Option-drag into a two-finger pinch mirrored about the
middle of the screen, which is a real multitouch gesture to the app.

  python3 pinch.py UDID OUT_DIR [--pinches N]

Writes OUT_DIR/pinch-N.mp4, frames around the flattest moment, a contact
sheet, and report.json; exits 1 if the photo blanked in any frame.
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

# Device size in points (iPhone 17 Pro Max), and the full-width Group Photos
# cell's share of the screen's height
DEVICE_W, DEVICE_H = 440, 956
CELL_TOP, CELL_BOTTOM = 0.07, 0.50
# A blanked photo (black, or a grey placeholder) leaves the cell nearly flat:
# its contrast falls from one frame to the next to well below the photo's.
# Zooming into a plain patch of the photo lowers it too, but gradually.
BLANK_CONTRAST = 0.4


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


def contrast( frame ):
    h = frame.shape[0]
    cell = frame[int( h * CELL_TOP ):int( h * CELL_BOTTOM )].astype( np.float32 )
    luma = 0.299 * cell[..., 0] + 0.587 * cell[..., 1] + 0.114 * cell[..., 2]
    return float( luma.std( ) )


def main( ):
    parser = argparse.ArgumentParser( )
    parser.add_argument( "udid" )
    parser.add_argument( "out" )
    parser.add_argument( "--pinches", type=int, default=3 )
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

        contrasts = []
        kept = []
        for frame in frames( video ):
            contrasts.append( contrast( frame ) )
            kept.append( Image.fromarray( frame ).reduce( 6 ) )
        if not contrasts:
            sys.exit( f"{video} has no frames" )
        baseline = contrasts[0]
        peak = int( np.argmin( contrasts ) )
        first = np.asarray( kept[0], dtype=np.float32 )
        last = np.asarray( kept[-1], dtype=np.float32 )
        changed = float( np.abs( first - last ).mean( ) )
        result = {
            "video": os.path.basename( video ),
            "frames": len( contrasts ),
            "baseline_contrast": round( baseline, 1 ),
            "lowest_contrast": round( contrasts[peak], 1 ),
            "lowest_frame": peak,
            # Near 0 when the pinch didn't register
            "first_to_last_change": round( changed, 2 ),
            "contrast_by_frame": [round( c, 1 ) for c in contrasts],
        }
        result["flashed"] = any(
            contrasts[i] < contrasts[i - 1] * BLANK_CONTRAST for i in range( 1, len( contrasts ) )
        )
        flashed = flashed or result["flashed"]
        report["pinches"].append( result )
        print( json.dumps( {k: v for k, v in result.items( ) if k != "contrast_by_frame"} ) )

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
    print( "FLASHED" if flashed else "No blank frame" )
    sys.exit( 1 if flashed else 0 )


if __name__ == "__main__":
    main( )
