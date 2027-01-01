#!/usr/bin/env python3
"""
Runs the app's three ONNX models with the complete ONNX Runtime 1.26.0 and saves
the inputs and outputs, for run_models.c to compare the app's reduced build with.

  python3 reference.py MODELS OUT    (pip install onnxruntime==1.26.0 numpy)

cases.txt has a line per case: model, input name, its dimensions ("1x3"), its
file, then name=file for each output. Files are raw floats.
"""
import os
import sys

import numpy as np
import onnxruntime as ort

models, out = sys.argv[1:3]
os.makedirs( out, exist_ok=True )
assert ort.__version__ == "1.26.0", ort.__version__
random = np.random.default_rng( 1 )


def sound( kind ):
    """5 s at 32 kHz: whistles, trills or near silence, in noise"""
    t = np.arange( 160000 ) / 32000
    wave = random.normal( 0, 0.002, t.size )
    if kind == "whistles":
        for start in ( 0.5, 1.7, 2.9, 4.0 ):
            on = np.clip( np.minimum( t - start, start + 0.6 - t ) * 20, 0, 1 )
            wave += 0.3 * on * np.sin( 2 * np.pi * ( 3200 * t + 90 * np.sin( 9 * t ) ) )
    if kind == "trill":
        on = ( np.sin( 2 * np.pi * 18 * t ) > 0 ) * ( t > 1 ) * ( t < 4 )
        wave += 0.2 * on * np.sin( 2 * np.pi * ( 5000 * t + 40 * np.sin( 2 * np.pi * 18 * t ) ) )
    return wave.astype( np.float32 )[None]


def photo( height, width, blobs ):
    """Dark ellipses with bright edges on a mottled background, 0-1, channels first"""
    y, x = np.mgrid[0:height, 0:width]
    image = np.repeat( 0.55 + 0.05 * np.sin( x / 23 ) * np.cos( y / 31 ), 3 ).reshape( height, width, 3 )
    for cx, cy, rx, ry in blobs:
        r = np.hypot( ( x - cx * width ) / ( rx * width ), ( y - cy * height ) / ( ry * height ) )
        image[r < 1] = [0.45, 0.2, 0.08]
        image[( r < 1 ) & ( r > 0.85 )] = [0.9, 0.8, 0.3]
    image += random.normal( 0, 0.02, image.shape )
    return np.clip( image, 0, 1 ).astype( np.float32 ).transpose( 2, 0, 1 )[None]


cases = [( "audio_id", "input", sound( kind ) ) for kind in ( "whistles", "trill", "quiet" )]
cases += [( "audio_geo", "input", np.array( [place], np.float32 ) )
          for place in ( ( 37.8, -122.3, 20 ), ( -33.9, 151.2, 44 ), ( 0.5, 37, 1 ) )]
cases += [
    ( "subject_detector", "images", photo( 640, 640, [( 0.5, 0.5, 0.2, 0.15 )] ) ),
    ( "subject_detector", "images", photo( 384, 512, [( 0.3, 0.4, 0.1, 0.2 ), ( 0.7, 0.6, 0.15, 0.1 )] ) ),
    # The sizes the app runs (SubjectDetection.h)
    ( "subject_detector", "images", photo( 576, 576, [( 0.4, 0.6, 0.2, 0.25 )] ) ),
    ( "subject_detector", "images", photo( 384, 384, [( 0.6, 0.5, 0.3, 0.2 )] ) ),
]

lines = []
for number, ( model, name, value ) in enumerate( cases ):
    # As the app opens them (AudioBirdId.m, ImageCropper.m)
    options = ort.SessionOptions( )
    options.add_session_config_entry( "mlas.disable_kleidiai", "1" )
    if model.startswith( "audio" ):
        options.add_session_config_entry( "session.disable_quant_qdq", "1" )
    session = ort.InferenceSession(
        os.path.join( models, f"{model}.onnx" ), options, providers=["CPUExecutionProvider"] )
    outputs = [o.name for o in session.get_outputs()]
    value.tofile( os.path.join( out, f"{number}.in" ) )
    line = [model, name, "x".join( map( str, value.shape ) ), f"{number}.in"]
    for output, result in zip( outputs, session.run( outputs, { name: value } ) ):
        result.astype( np.float32 ).tofile( os.path.join( out, f"{number}.{output}" ) )
        line.append( f"{output}={number}.{output}" )
        print( model, output, result.shape, "largest", float( result.max() ) )
    lines.append( " ".join( line ) )
with open( os.path.join( out, "cases.txt" ), "w" ) as f:
    f.write( "\n".join( lines ) + "\n" )
