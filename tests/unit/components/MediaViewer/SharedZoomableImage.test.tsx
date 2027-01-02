import { act } from "@testing-library/react-native";
import type { SharedZoomableImageRef } from "components/MediaViewer/SharedZoomableImage";
import SharedZoomableImage from "components/MediaViewer/SharedZoomableImage";
import React from "react";
import * as Worklets from "react-native-worklets";
import type { CropPanContext } from "sharedHelpers/cropPanTranslateLimits";
import { clampToCropPanLimits } from "sharedHelpers/cropPanTranslateLimits";
import transformZoomedAroundCentre from "sharedHelpers/transformZoomedAroundCentre";
import { renderComponent } from "tests/helpers/render";

const mockOverlay = jest.fn( );
jest.mock( "components/MediaViewer/ExposureImageOverlay", ( ) => ( {
  __esModule: true,
  exposureOverlaySupported: true,
  default: ( props: object ) => {
    mockOverlay( props );
    return null;
  },
} ) );

const START = {
  scale: 4, translateX: 0, translateY: 0, focalX: -900, focalY: -500,
};
const CROP_LIMITS: CropPanContext = {
  imageWidth: 4000, imageHeight: 3000, viewportWidth: 400, viewportHeight: 400, cropSize: 300,
};

const nextFrame = ( ) => act( async ( ) => {
  await new Promise( resolve => { setTimeout( resolve, 50 ); } );
} );

const mountZoomable = ( cropPanContext?: CropPanContext ) => {
  const ref = React.createRef<SharedZoomableImageRef>( );
  renderComponent(
    <SharedZoomableImage ref={ref} uri="file:///photo.jpg" cropPanContext={cropPanContext} />,
  );
  return ref.current as SharedZoomableImageRef;
};

describe( "SharedZoomableImage", ( ) => {
  it.each( [
    ["about the given point", undefined, 2],
    ["within the crop's limits", CROP_LIMITS, 1.05],
  ] )( "zooms %s without reading the transform into JS", async ( _, limits, scale ) => {
    const zoomable = mountZoomable( limits );
    zoomable.applyTransform( START );
    await nextFrame( );
    const runOnUISync = jest.spyOn( Worklets, "runOnUISync" );

    zoomable.zoomAround( scale, 200, 200 );
    await nextFrame( );

    expect( runOnUISync ).not.toHaveBeenCalled( );
    runOnUISync.mockRestore( );
    const zoomed = transformZoomedAroundCentre( START, scale, 200, 200 );
    expect( zoomable.readTransform( ) ).toEqual( limits
      ? clampToCropPanLimits( limits, zoomed )
      : zoomed );
  } );

  // The slider's last move, then Save
  it( "reads back where a drag of the slider ended", async ( ) => {
    const zoomable = mountZoomable( );
    [2, 3, 5].forEach( scale => zoomable.zoomAround( scale, 200, 200 ) );
    await nextFrame( );
    expect( zoomable.readTransform( ).scale ).toBe( 5 );
  } );

  describe( "with a brightness", ( ) => {
    const REGION = {
      crop: {
        x: 0.4, y: 0.3, w: 0.1, h: 0.15,
      },
      frame: {
        left: 72, top: 63, width: 18, height: 18,
      },
    };
    const uri = "file:///photo.jpg";
    const drawOverlays = ( props: object ) => {
      mockOverlay.mockClear( );
      renderComponent(
        <SharedZoomableImage
          uri={uri}
          fullResolution
          maxPixelSize={540}
          brightness={1.5}
          {...props}
        />,
      );
      return mockOverlay.mock.calls.map( ( [drawn] ) => drawn );
    };

    it( "brightens only the framed part at full sharpness, over a small whole photo", ( ) => {
      expect( drawOverlays( { detail: 5376, detailRegion: REGION } ) ).toEqual( [
        { uri, brightness: 1.5, maxPixelSize: 540 },
        {
          uri, brightness: 1.5, maxPixelSize: 5376, cropRect: REGION.crop,
        },
      ] );
    } );

    it( "brightens the whole photo sharply once it's pinched", ( ) => {
      expect( drawOverlays( { detail: true } ) ).toEqual( [
        { uri, brightness: 1.5, maxPixelSize: 540 },
        { uri, brightness: 1.5, maxPixelSize: 4096 },
      ] );
    } );

    it( "brightens a photo without a sharper copy once", ( ) => {
      expect( drawOverlays( { } ) ).toEqual( [{ uri, brightness: 1.5, maxPixelSize: 540 }] );
    } );
  } );
} );
