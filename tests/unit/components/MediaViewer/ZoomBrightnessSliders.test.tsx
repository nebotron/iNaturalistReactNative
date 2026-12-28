import { act, screen } from "@testing-library/react-native";
import { ZoomBrightnessSliders, zoomPosToScale } from "components/MediaViewer/IdentifyPhoto";
import React, { useEffect } from "react";
import { useSharedValue } from "react-native-reanimated";
import useIdentifyPhotoControls from "sharedHooks/useIdentifyPhotoControls";
import { renderComponent } from "tests/helpers/render";

type Controls = ReturnType<typeof useIdentifyPhotoControls>;

const Host = ( { onRendered }: { onRendered: ( controls: Controls ) => void } ) => {
  const controls = useIdentifyPhotoControls( );
  // No dependencies, so it's called on every render
  useEffect( ( ) => onRendered( controls ) );
  const liveStops = useSharedValue( 0 );
  return (
    <ZoomBrightnessSliders
      liveZoomScale={controls.liveZoomScale}
      brightnessStops={0}
      exposureStopsMin={-1}
      exposureStopsMax={4}
      onZoomChange={controls.handleZoomChange}
      onZoomComplete={( ) => undefined}
      brightnessLiveStops={liveStops}
      onBrightnessComplete={( ) => undefined}
      zoomAccessibilityLabel="Zoom"
      brightnessAccessibilityLabel="Brightness"
    />
  );
};

describe( "ZoomBrightnessSliders", ( ) => {
  beforeEach( ( ) => {
    jest.useFakeTimers( );
  } );
  afterEach( ( ) => jest.useRealTimers( ) );

  it( "follows the photo's zoom without re-rendering the screen", ( ) => {
    const onRendered = jest.fn<void, [Controls]>( );
    renderComponent( <Host onRendered={onRendered} /> );
    act( ( ) => { jest.advanceTimersByTime( 1000 ); } );
    const [{ handleScaleChange }] = onRendered.mock.lastCall as [Controls];
    onRendered.mockClear( );

    [0.1, 0.2, 0.3, 0.4, 0.5].forEach( pos => {
      act( ( ) => {
        handleScaleChange( zoomPosToScale( pos ) );
        jest.advanceTimersByTime( 16 );
      } );
    } );
    act( ( ) => { jest.advanceTimersByTime( 1000 ); } );

    expect( screen.getByLabelText( "Zoom" ) ).toHaveAccessibilityValue( { now: 50 } );
    expect( onRendered ).not.toHaveBeenCalled( );
  } );
} );
