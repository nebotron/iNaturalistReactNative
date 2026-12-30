import { read } from "@dr.pogodin/react-native-fs";
import { Platform } from "react-native";

const PNG = "not really a png";
const NUM_SPECIES = 300;
// Taxa 10, 20, ... each with an image at column 100, row 0, 50 wide and 606 tall
const makeFile = ( ) => {
  const header = Buffer.alloc( 20 );
  header.write( "SRNG" );
  [NUM_SPECIES, 900, 606, 8375].forEach( ( v, i ) => header.writeUInt32LE( v, 4 + i * 4 ) );
  const index = Buffer.alloc( 20 * NUM_SPECIES );
  const images = [];
  let offset = header.length + index.length;
  for ( let i = 0; i < NUM_SPECIES; i += 1 ) {
    const image = Buffer.from( `${PNG} ${i}` );
    index.writeUInt32LE( ( i + 1 ) * 10, i * 20 );
    index.writeUInt32LE( offset, i * 20 + 4 );
    index.writeUInt32LE( image.length, i * 20 + 8 );
    [100, 0, 50, 606].forEach( ( v, j ) => index.writeUInt16LE( v, i * 20 + 12 + j * 2 ) );
    offset += image.length;
    images.push( image );
  }
  return Buffer.concat( [header, index, ...images] );
};

describe( "fetchSpeciesRange", ( ) => {
  const file = makeFile( );
  const originalOS = Platform.OS;
  let fetchSpeciesRange;

  beforeEach( ( ) => {
    Platform.OS = "ios";
    read.mockImplementation( async ( _path, length, position, encoding ) => file
      .subarray( position, position + length )
      .toString( encoding === "base64"
        ? "base64"
        : "latin1" ) );
    // eslint-disable-next-line global-require
    fetchSpeciesRange = require( "sharedHelpers/speciesRanges" ).default;
  } );

  afterEach( ( ) => {
    Platform.OS = originalOS;
    read.mockReset( );
  } );

  it.each( [1, 2, 64, 65, 150, 299, 300] )( "finds the image of species %i", async nth => {
    const range = await fetchSpeciesRange( nth * 10 );
    const image = Buffer.from( range.uri.split( "base64," )[1], "base64" ).toString( );
    expect( image ).toBe( `${PNG} ${nth - 1}` );
  } );

  it( "places the image on the map", async ( ) => {
    const { bounds: [[north, east], [south, west]] } = await fetchSpeciesRange( 10 );
    expect( north ).toBeCloseTo( 83.75 );
    // The bottom of the image, just past the 60 degrees south it's drawn to
    expect( south ).toBeCloseTo( -60, 0 );
    expect( west ).toBeCloseTo( -140 );
    expect( east ).toBeCloseTo( -120 );
  } );

  it.each( [1, 15, 3001] )( "has no range for taxon %i, which isn't in the file", async id => {
    expect( await fetchSpeciesRange( id ) ).toBeNull( );
  } );

  it( "has no range on Android, where the file isn't in the app", async ( ) => {
    Platform.OS = "android";
    expect( await fetchSpeciesRange( 10 ) ).toBeNull( );
    expect( read ).not.toHaveBeenCalled( );
  } );
} );
