import { squareAroundCrops } from "sharedHelpers/normalizedCropTypes";

const expectCrop = ( actual: object, expected: Record<string, number> ) => {
  Object.entries( expected ).forEach( ( [key, value] ) => {
    expect( actual ).toHaveProperty( key, expect.closeTo( value ) );
  } );
};

describe( "squareAroundCrops", ( ) => {
  it( "is the smallest square in pixels around both crops", ( ) => {
    // 800 x 200 px of a 2000 x 1000 photo
    expectCrop( squareAroundCrops( [
      {
        x: 0.3, y: 0.4, w: 0.1, h: 0.2,
      },
      {
        x: 0.6, y: 0.4, w: 0.1, h: 0.2,
      },
    ], 2000, 1000 ), {
      x: 0.3, y: 0.1, w: 0.4, h: 0.8,
    } );
  } );

  it( "stays inside the photo", ( ) => {
    expectCrop( squareAroundCrops( [
      {
        x: 0.1, y: 0, w: 0.4, h: 0.1,
      },
    ], 1000, 1000 ), {
      x: 0.1, y: 0, w: 0.4, h: 0.4,
    } );
  } );

  it( "spans the photo's short side when the square is longer", ( ) => {
    expectCrop( squareAroundCrops( [
      {
        x: 0.1, y: 0.2, w: 0.8, h: 0.2,
      },
    ], 2000, 1000 ), {
      x: 0.1, y: 0, w: 0.8, h: 1,
    } );
  } );
} );
