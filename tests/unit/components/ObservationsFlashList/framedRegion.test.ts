import { framedRegion } from "components/ObservationsFlashList/ObsImageZoomable";

const SIZE = 130;
// A 32MP photo, 4:3
const WIDTH = 6560;
const HEIGHT = 4920;

describe( "framedRegion", ( ) => {
  it( "keeps the window a tile framed on a small subject shows", ( ) => {
    const crop = {
      x: 0.45, y: 0.4, w: 0.1, h: 0.12,
    };
    const region = framedRegion( crop, SIZE, WIDTH, HEIGHT );
    if ( !region ) throw new Error( "no region" );
    // The subject is inside it
    expect( region.crop.x ).toBeLessThanOrEqual( crop.x );
    expect( region.crop.y ).toBeLessThanOrEqual( crop.y );
    expect( region.crop.x + region.crop.w ).toBeGreaterThanOrEqual( crop.x + crop.w );
    expect( region.crop.y + region.crop.h ).toBeGreaterThanOrEqual( crop.y + crop.h );
    // A small part of the photo, not the whole of it
    expect( region.crop.w * region.crop.h ).toBeLessThan( 0.05 );
    // Drawn where that part of the contained photo sits in the tile: the
    // photo's long side fills the tile, letterboxed top and bottom
    const containHeight = SIZE * ( HEIGHT / WIDTH );
    const top = ( SIZE - containHeight ) / 2;
    expect( region.frame.left ).toBeCloseTo( region.crop.x * SIZE );
    expect( region.frame.top ).toBeCloseTo( top + region.crop.y * containHeight );
    expect( region.frame.width ).toBeCloseTo( region.crop.w * SIZE );
    expect( region.frame.height ).toBeCloseTo( region.crop.h * containHeight );
  } );

  it( "stays inside the photo for a subject at its edge", ( ) => {
    const region = framedRegion( {
      x: 0.95, y: 0, w: 0.05, h: 0.06,
    }, SIZE, WIDTH, HEIGHT );
    if ( !region ) throw new Error( "no region" );
    expect( region.crop.x ).toBeGreaterThanOrEqual( 0 );
    expect( region.crop.y ).toBeGreaterThanOrEqual( 0 );
    expect( region.crop.x + region.crop.w ).toBeCloseTo( 1 );
    expect( region.crop.y ).toBe( 0 );
  } );

  it( "is the whole photo when the framing shows all of it", ( ) => {
    const region = framedRegion( {
      x: 0, y: 0, w: 1, h: 1,
    }, SIZE, WIDTH, HEIGHT );
    expect( region?.crop ).toEqual( {
      x: 0, y: 0, w: 1, h: 1,
    } );
  } );
} );
