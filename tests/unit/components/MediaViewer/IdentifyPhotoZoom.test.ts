import {
  clampToLetterboxLimits,
  transformZoomedAroundCentre,
} from "components/MediaViewer/IdentifyPhoto";
import { letterboxLimit } from "sharedHooks/imageZoom/utils/limits";

const VIEW = 400;
const total = ( t: { translateX: number; focalX: number } ) => t.translateX + t.focalX;

describe( "letterboxLimit", ( ) => {
  it( "keeps a photo centred at scale 1", ( ) => {
    expect( letterboxLimit( VIEW, VIEW, 1 ) ).toBe( 0 );
    expect( letterboxLimit( VIEW, 225, 1 ) ).toBe( 0 );
  } );

  it( "lets the view's centre approach the photo's edge when zoomed in", ( ) => {
    const limit = letterboxLimit( VIEW, VIEW, 8 );
    expect( limit ).toBeLessThanOrEqual( ( VIEW * 8 ) / 2 );
    expect( limit ).toBeGreaterThan( ( VIEW * 8 ) / 2 - VIEW / 8 );
  } );

  it( "never stops the photo covering the view once it's big enough", ( ) => {
    expect( letterboxLimit( VIEW, VIEW, 3 ) ).toBeGreaterThanOrEqual( ( VIEW * 3 - VIEW ) / 2 );
  } );
} );

describe( "zooming a wide photo out from near its right edge", ( ) => {
  // A 4:3 landscape photo fills the square's width, letterboxed top and bottom.
  const imageWidth = 4000;
  const imageHeight = 3000;
  // Zoomed in 4x with the view centred near the photo's right edge.
  const zoomedIn = {
    scale: 4, translateX: 0, translateY: 0, focalX: -750, focalY: 0,
  };

  it( "returns the photo to the middle at full zoom-out", ( ) => {
    const out = clampToLetterboxLimits(
      transformZoomedAroundCentre( zoomedIn, 1, VIEW / 2, VIEW / 2 ),
      VIEW,
      imageWidth,
      imageHeight,
    );
    expect( out.scale ).toBe( 1 );
    expect( total( out ) ).toBeCloseTo( 0 );
  } );

  it( "keeps the photo within its settled limits part way out", ( ) => {
    const out = clampToLetterboxLimits(
      transformZoomedAroundCentre( zoomedIn, 2, VIEW / 2, VIEW / 2 ),
      VIEW,
      imageWidth,
      imageHeight,
    );
    expect( Math.abs( total( out ) ) ).toBeLessThanOrEqual( letterboxLimit( VIEW, VIEW, 2 ) );
  } );

  it( "leaves a position already within the limits alone", ( ) => {
    const within = {
      scale: 4, translateX: 0, translateY: 0, focalX: -300, focalY: 50,
    };
    expect( clampToLetterboxLimits( within, VIEW, imageWidth, imageHeight ) ).toEqual( within );
  } );
} );
