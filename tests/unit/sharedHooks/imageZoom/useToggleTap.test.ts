import { act, renderHook } from "@testing-library/react-native";
import { DOUBLE_TAP_MAX_DELAY_MS } from "sharedHooks/imageZoom/constants";
import useToggleTap from "sharedHooks/imageZoom/useToggleTap";

const press = ( hook: ReturnType<typeof useToggleTap> ) => act( ( ) => {
  hook.onPressIn( );
  hook.onPress( );
} );

describe( "useToggleTap", ( ) => {
  beforeEach( ( ) => jest.useFakeTimers( ) );
  afterEach( ( ) => jest.useRealTimers( ) );

  it( "toggles at once on a tap", ( ) => {
    const toggle = jest.fn( );
    const { result } = renderHook( ( ) => useToggleTap( toggle, true ) );
    press( result.current );
    expect( toggle ).toHaveBeenCalledTimes( 1 );
  } );

  it( "toggles back on a double-tap, once", ( ) => {
    const toggle = jest.fn( );
    const { result } = renderHook( ( ) => useToggleTap( toggle, true ) );
    press( result.current );
    press( result.current );
    expect( toggle ).toHaveBeenCalledTimes( 2 );
  } );

  it( "toggles back when the zoom cancels the second press", ( ) => {
    const toggle = jest.fn( );
    const { result } = renderHook( ( ) => useToggleTap( toggle, true ) );
    press( result.current );
    act( ( ) => {
      result.current.onPressIn( );
      result.current.onDoubleTap( );
    } );
    expect( toggle ).toHaveBeenCalledTimes( 2 );

    act( ( ) => { jest.advanceTimersByTime( DOUBLE_TAP_MAX_DELAY_MS ); } );
    press( result.current );
    expect( toggle ).toHaveBeenCalledTimes( 3 );
  } );

  it( "toggles back once when the second press completes around the zoom", ( ) => {
    const toggle = jest.fn( );
    const { result } = renderHook( ( ) => useToggleTap( toggle, true ) );
    press( result.current );
    act( ( ) => {
      result.current.onPressIn( );
      result.current.onDoubleTap( );
      result.current.onPress( );
    } );
    expect( toggle ).toHaveBeenCalledTimes( 2 );

    press( result.current );
    press( result.current );
    act( ( ) => result.current.onDoubleTap( ) );
    expect( toggle ).toHaveBeenCalledTimes( 4 );
  } );

  it( "leaves the tap alone when a scroll starts right after it", ( ) => {
    const toggle = jest.fn( );
    const { result } = renderHook( ( ) => useToggleTap( toggle, true ) );
    press( result.current );
    // The scroll takes the touch, so its press never completes
    act( ( ) => result.current.onPressIn( ) );
    expect( toggle ).toHaveBeenCalledTimes( 1 );

    press( result.current );
    expect( toggle ).toHaveBeenCalledTimes( 2 );
  } );

  it( "treats a later tap as a tap of its own, acting on release", ( ) => {
    const toggle = jest.fn( );
    const { result } = renderHook( ( ) => useToggleTap( toggle, true ) );
    press( result.current );
    act( ( ) => { jest.advanceTimersByTime( DOUBLE_TAP_MAX_DELAY_MS ); } );
    act( ( ) => result.current.onPressIn( ) );
    expect( toggle ).toHaveBeenCalledTimes( 1 );
    act( ( ) => result.current.onPress( ) );
    expect( toggle ).toHaveBeenCalledTimes( 2 );
  } );
} );
