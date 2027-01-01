import { act, renderHook } from "@testing-library/react-native";
import useScrollToOffset from "sharedHooks/useScrollToOffset";

const setup = ( ) => {
  const scrollTo = jest.fn( );
  const scrollViewRef = { current: { scrollTo } };
  const { result, unmount } = renderHook( ( ) => useScrollToOffset( scrollViewRef ) );
  // The handlers from the first render, as when one commit sends both events
  return { ...result.current, scrollTo, unmount };
};

const waitUntilIdle = ( ) => act( ( ) => { jest.advanceTimersByTime( 1000 ); } );

describe( "useScrollToOffset", ( ) => {
  const { cancelIdleCallback, requestIdleCallback } = global;

  beforeEach( ( ) => {
    jest.useFakeTimers( );
    global.requestIdleCallback = callback => setTimeout( callback, 0 );
    global.cancelIdleCallback = id => clearTimeout( id );
  } );

  afterEach( ( ) => {
    jest.useRealTimers( );
    Object.assign( global, { cancelIdleCallback, requestIdleCallback } );
  } );

  it( "scrolls to the item whichever layout arrives first", ( ) => {
    const itemFirst = setup( );
    itemFirst.setOffsetToActivityItem( { y: 200 } );
    itemFirst.setHeightOfContentAboveSection( { height: 900 } );
    waitUntilIdle( );
    expect( itemFirst.scrollTo.mock.calls ).toEqual( [[{ y: 1100, animated: true }]] );

    const contentFirst = setup( );
    contentFirst.setHeightOfContentAboveSection( { height: 900 } );
    contentFirst.setOffsetToActivityItem( { y: 200 } );
    waitUntilIdle( );
    expect( contentFirst.scrollTo.mock.calls ).toEqual( [[{ y: 1100, animated: true }]] );
  } );

  it( "follows the item when the layout changes after scrolling", ( ) => {
    const hook = setup( );
    hook.setHeightOfContentAboveSection( { height: 900 } );
    hook.setOffsetToActivityItem( { y: 200 } );
    waitUntilIdle( );
    hook.setHeightOfContentAboveSection( { height: 1000 } );
    waitUntilIdle( );
    expect( hook.scrollTo ).toHaveBeenLastCalledWith( { y: 1200, animated: true } );
    hook.setOffsetToActivityItem( { y: 300 } );
    waitUntilIdle( );
    expect( hook.scrollTo ).toHaveBeenLastCalledWith( { y: 1300, animated: true } );
  } );

  it( "does not scroll without an item to scroll to", ( ) => {
    const hook = setup( );
    hook.setHeightOfContentAboveSection( { height: 900 } );
    waitUntilIdle( );
    expect( hook.scrollTo ).not.toHaveBeenCalled( );
  } );

  it( "does not scroll once stopped or unmounted", ( ) => {
    const stopped = setup( );
    stopped.setHeightOfContentAboveSection( { height: 900 } );
    stopped.setOffsetToActivityItem( { y: 200 } );
    stopped.stopScrollingToItem( );
    stopped.setHeightOfContentAboveSection( { height: 1000 } );
    waitUntilIdle( );
    expect( stopped.scrollTo ).not.toHaveBeenCalled( );

    const unmounted = setup( );
    unmounted.setHeightOfContentAboveSection( { height: 900 } );
    unmounted.setOffsetToActivityItem( { y: 200 } );
    unmounted.unmount( );
    waitUntilIdle( );
    expect( unmounted.scrollTo ).not.toHaveBeenCalled( );
  } );
} );
