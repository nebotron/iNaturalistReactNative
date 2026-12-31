import { act, fireEvent, screen } from "@testing-library/react-native";
import FineSlider from "components/MediaViewer/FineSlider";
import React from "react";
import type { PanGesture } from "react-native-gesture-handler";
import { getByGestureTestId } from "react-native-gesture-handler/jest-utils";
import type { ReactTestInstance } from "react-test-renderer";
import { renderComponent } from "tests/helpers/render";

const TRACK_WIDTH = 500;

// One point of travel is 0.01, and the snap zone reaches 20 points either side
// of 0
const renderSlider = async (
  value: number,
  onComplete: ( value: number ) => void,
  snapValue = 0,
) => {
  renderComponent(
    <FineSlider
      value={value}
      minimumValue={-1}
      maximumValue={4}
      snapValue={snapValue}
      snapThreshold={0.2}
      onComplete={onComplete}
      accessibilityLabel="Brightness"
    />,
  );
  const track = screen.getByLabelText( "Brightness" ).children[0] as ReactTestInstance;
  fireEvent( track, "layout", { nativeEvent: { layout: { width: TRACK_WIDTH } } } );
  // The gesture is re-registered, now enabled, in a microtask
  await act( async ( ) => { await jest.runOnlyPendingTimersAsync( ); } );
};

// One touch event a frame: under Jest a shared value set in one event is only
// readable a frame later, so fireGestureHandler's burst of events can't be used
const drag = async ( ...xs: number[] ) => {
  const { handlers } = getByGestureTestId( "FineSlider.Brightness" ) as PanGesture;
  const send = ( handler: unknown, x: number ) => act( async ( ) => {
    ( handler as ( event: { x: number } ) => void )( { x } );
    await jest.advanceTimersByTimeAsync( 32 );
  } );
  await send( handlers.onStart, 0 );
  for ( let i = 0; i < xs.length; i += 1 ) {
    // eslint-disable-next-line no-await-in-loop
    await send( handlers.onUpdate, xs[i] );
  }
  await send( handlers.onFinalize, xs[xs.length - 1] );
};

describe( "FineSlider", ( ) => {
  beforeEach( ( ) => { jest.useFakeTimers( ); } );
  afterEach( ( ) => { jest.useRealTimers( ); } );

  it( "leaves the snap value as soon as a drag from it gets going", async ( ) => {
    const onComplete = jest.fn( );
    await renderSlider( 0, onComplete );
    await drag( 5, 10 );
    expect( onComplete ).toHaveBeenLastCalledWith( expect.closeTo( 0.1 ) );
  } );

  it( "stays on the snap value through a stray touch", async ( ) => {
    const onComplete = jest.fn( );
    await renderSlider( 0, onComplete );
    await drag( 1, 3 );
    expect( onComplete ).toHaveBeenLastCalledWith( 0 );
  } );

  it( "snaps when a drag comes back to the snap value", async ( ) => {
    const onComplete = jest.fn( );
    await renderSlider( 0, onComplete );
    await drag( 60, 15 );
    expect( onComplete ).toHaveBeenLastCalledWith( 0 );
  } );

  it( "snaps when a drag from elsewhere reaches the snap value", async ( ) => {
    const onComplete = jest.fn( );
    await renderSlider( 1, onComplete );
    await drag( -50, -90 );
    expect( onComplete ).toHaveBeenLastCalledWith( 0 );
  } );

  // The track starts 10 points into the row, which absolute children ignore
  it.each( [
    ["start", -1, 10],
    ["end", 4, 10 + TRACK_WIDTH - 2],
  ] )( "keeps the tick within the track at its %s", async ( _end, snapValue, left ) => {
    await renderSlider( 1, jest.fn( ), snapValue );
    expect( screen.getByTestId( "FineSlider.tick" ) ).toHaveStyle( { left } );
  } );
} );
