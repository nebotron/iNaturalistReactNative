import { act, renderHook } from "@testing-library/react-native";
import type { SharedValue } from "react-native-reanimated";
import { useSharedValue } from "react-native-reanimated";
import { useGestures } from "sharedHooks/imageZoom/useGestures";

jest.mock( "react-native-reanimated", ( ) => {
  const actual = jest.requireActual( "react-native-reanimated" );
  return {
    __esModule: true,
    ...actual,
    default: actual.default,
    useSharedValue: jest.fn( actual.useSharedValue ),
  };
} );

type Handler = ( ...args: unknown[] ) => void;
interface FakeGesture {
  handlerName: string;
  config: { minPointers?: number; numberOfTaps?: number };
  handlers: Record<"onStart" | "onUpdate" | "onEnd" | "onFinalize", Handler>;
}

const baseProps = {
  width: 300,
  height: 300,
  center: { x: 150, y: 150 },
};

const setUp = ( props = {} ) => {
  const { result } = renderHook( ( ) => useGestures( { ...baseProps, ...props } ) );
  const all = ( result.current.gestures as unknown as {
    toGestureArray: ( ) => FakeGesture[];
  } ).toGestureArray( );
  const named = ( name: string ) => all.filter( g => g.handlerName === name );
  return {
    result,
    pinch: named( "PinchGestureHandler" )[0],
    pan: named( "PanGestureHandler" )[0],
    taps: named( "TapGestureHandler" ),
    // Scale, then the total offset of the photo's centre from the view's
    framing: ( ) => {
      const { scale, translate, focal } = result.current.transform;
      return [
        scale.value,
        translate.x.value + focal.x.value,
        translate.y.value + focal.y.value,
      ].map( value => Math.round( value * 1000 ) / 1000 );
    },
  };
};

const pinchEvent = ( scale: number, focalX: number, focalY: number, numberOfPointers = 2 ) => ( {
  scale, focalX, focalY, numberOfPointers,
} );

describe( "zoom gestures", ( ) => {
  it( "keeps the pinched point under the fingers", ( ) => {
    const { pinch, framing } = setUp( );
    pinch.handlers.onStart( pinchEvent( 1, 200, 100 ) );
    pinch.handlers.onUpdate( pinchEvent( 2, 210, 120 ) );
    // The point 50 right and 50 above centre, at twice the size, is 100 and
    // 100 out; the fingers are 60 right and 30 above
    expect( framing( ) ).toEqual( [2, -40, 70] );
    pinch.handlers.onEnd( pinchEvent( 2, 210, 120 ), true );
    pinch.handlers.onFinalize( pinchEvent( 2, 210, 120 ), true );

    // A second pinch goes on from there
    pinch.handlers.onStart( pinchEvent( 1, 150, 150 ) );
    pinch.handlers.onUpdate( pinchEvent( 1.5, 150, 150 ) );
    expect( framing( ) ).toEqual( [3, -60, 105] );
  } );

  it( "doesn't jump when a finger lifts mid-pinch", ( ) => {
    const { pinch, framing } = setUp( );
    pinch.handlers.onStart( pinchEvent( 1, 150, 150 ) );
    pinch.handlers.onUpdate( pinchEvent( 2, 170, 150 ) );
    expect( framing( ) ).toEqual( [2, 20, 0] );
    pinch.handlers.onUpdate( pinchEvent( 2, 250, 90, 1 ) );
    expect( framing( ) ).toEqual( [2, 20, 0] );
  } );

  it( "pans from where a pinch left the photo", ( ) => {
    const { pinch, pan, framing } = setUp( );
    pinch.handlers.onStart( pinchEvent( 1, 150, 150 ) );
    pinch.handlers.onUpdate( pinchEvent( 2, 170, 150 ) );
    pinch.handlers.onFinalize( pinchEvent( 2, 170, 150 ), true );
    pan.handlers.onStart( { translationX: 0, translationY: 0 } );
    pan.handlers.onUpdate( { translationX: 15, translationY: -5 } );
    expect( framing( ) ).toEqual( [2, 35, -5] );
    pan.handlers.onFinalize( { translationX: 15, translationY: -5 }, true );
    // Its touch is over
    pan.handlers.onUpdate( { translationX: 90, translationY: 90 } );
    expect( framing( ) ).toEqual( [2, 35, -5] );
  } );

  it( "pinches on from a framing applied before or during the pinch", ( ) => {
    const { result, pinch, framing } = setUp( );
    const apply = ( scale: number, focalX: number ) => act( ( ) => {
      result.current.applyTransform( {
        scale, focalX, focalY: 0, translateX: 0, translateY: 0,
      } );
    } );
    apply( 3, 30 );
    pinch.handlers.onStart( pinchEvent( 1, 150, 150 ) );
    pinch.handlers.onUpdate( pinchEvent( 2, 150, 150 ) );
    expect( framing( ) ).toEqual( [6, 60, 0] );
    apply( 2, 10 );
    pinch.handlers.onUpdate( pinchEvent( 2, 150, 150 ) );
    expect( framing( ) ).toEqual( [4, 20, 0] );
  } );

  it( "ignores a pinch while another gesture holds the lock", ( ) => {
    const gestureLock = { value: 99, get: ( ) => 99, set: jest.fn( ) };
    const { pinch, framing } = setUp( {
      gestureLock: gestureLock as unknown as SharedValue<number>,
    } );
    pinch.handlers.onStart( pinchEvent( 1, 150, 150 ) );
    pinch.handlers.onUpdate( pinchEvent( 2, 150, 150 ) );
    expect( framing( ) ).toEqual( [1, 0, 0] );
  } );

  // Every pinchable photo in a grid mounts this, and each shared value stays in
  // the JS heap for as long as its photo does
  it( "makes few shared values", ( ) => {
    jest.mocked( useSharedValue ).mockClear( );
    setUp( { isSingleFingerPanEnabled: false } );
    expect( jest.mocked( useSharedValue ).mock.calls.length ).toBeLessThanOrEqual( 6 );
  } );
} );
