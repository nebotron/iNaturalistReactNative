import { act, renderHook } from "@testing-library/react-native";
import { DOUBLE_TAP_MAX_DELAY_MS } from "sharedHooks/imageZoom/constants";
import useTapUnlessDoubleTap from "sharedHooks/imageZoom/useTapUnlessDoubleTap";

const press = ( hook: ReturnType<typeof useTapUnlessDoubleTap>, action: ( ) => void ) => {
  act( ( ) => {
    hook.onPressIn( );
    hook.tap( action );
  } );
};

describe( "useTapUnlessDoubleTap", ( ) => {
  beforeEach( ( ) => jest.useFakeTimers( ) );
  afterEach( ( ) => jest.useRealTimers( ) );

  it( "acts on a single tap once the double-tap window has passed", ( ) => {
    const action = jest.fn( );
    const { result } = renderHook( ( ) => useTapUnlessDoubleTap( true ) );
    press( result.current, action );
    expect( action ).not.toHaveBeenCalled( );
    act( ( ) => { jest.advanceTimersByTime( DOUBLE_TAP_MAX_DELAY_MS ); } );
    expect( action ).toHaveBeenCalledTimes( 1 );
  } );

  it( "does nothing on a double-tap, which zooms the photo instead", ( ) => {
    const action = jest.fn( );
    const { result } = renderHook( ( ) => useTapUnlessDoubleTap( true ) );
    press( result.current, action );
    act( ( ) => { jest.advanceTimersByTime( DOUBLE_TAP_MAX_DELAY_MS / 2 ); } );
    press( result.current, action );
    act( ( ) => { jest.advanceTimersByTime( DOUBLE_TAP_MAX_DELAY_MS * 2 ); } );
    expect( action ).not.toHaveBeenCalled( );
  } );

  it( "acts on the next tap after a double-tap", ( ) => {
    const action = jest.fn( );
    const { result } = renderHook( ( ) => useTapUnlessDoubleTap( true ) );
    press( result.current, action );
    press( result.current, action );
    act( ( ) => { jest.advanceTimersByTime( DOUBLE_TAP_MAX_DELAY_MS * 2 ); } );
    press( result.current, action );
    act( ( ) => { jest.advanceTimersByTime( DOUBLE_TAP_MAX_DELAY_MS ); } );
    expect( action ).toHaveBeenCalledTimes( 1 );
  } );

  it( "acts at once when the photo can't zoom", ( ) => {
    const action = jest.fn( );
    const { result } = renderHook( ( ) => useTapUnlessDoubleTap( false ) );
    press( result.current, action );
    expect( action ).toHaveBeenCalledTimes( 1 );
  } );
} );
