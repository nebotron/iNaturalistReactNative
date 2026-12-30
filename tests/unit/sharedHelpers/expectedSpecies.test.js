import { read } from "@dr.pogodin/react-native-fs";
import fetchExpectedSpecies from "sharedHelpers/expectedSpecies";

// A world of 16 columns of 22.5° and 2 rows down from 45°N. Row 0 stores
// columns 0 and 9, row 1 column 9. Two numbers per cell.
const mockFile = ( ( ) => {
  const u32 = n => {
    const b = Buffer.alloc( 4 );
    b.writeUInt32LE( n );
    return b;
  };
  const f32 = n => {
    const b = Buffer.alloc( 4 );
    b.writeFloatLE( n );
    return b;
  };
  return Buffer.concat( [
    Buffer.from( "SCNT" ),
    ...[2, 2, 2, 16, 4500].map( u32 ),
    u32( 0 ), f32( 0.5 ), f32( 0.25 ),
    u32( 3 ), f32( 0.125 ), f32( 0 ),
    u32( 0 ), u32( 2 ),
    Buffer.from( [0b1, 0b10, 0, 0b10] ),
    Buffer.from( Int8Array.from( [2, 4, 40, -8, -100, 4] ).buffer ),
  ] );
} )( );

beforeEach( ( ) => {
  read.mockReset( );
  read.mockImplementation( async ( _path, length, position ) => mockFile
    .subarray( position, position + length ).toString( "latin1" ) );
} );

const first = { latitude: 40, longitude: -179 };
const second = { latitude: 40, longitude: 30 };
const third = { latitude: 10, longitude: 30 };
const sea = { latitude: 40, longitude: 60 };
const beyond = { latitude: 80, longitude: 30 };

describe( "fetchExpectedSpecies", ( ) => {
  it( "adds up each point's numbers, with none at sea and never fewer than none", async ( ) => {
    expect( await fetchExpectedSpecies( [first, second, third, sea, beyond] ) )
      .toEqual( [2, 18, 0, 0, 0] );
  } );

  it( "counts only the taxa asked for", async ( ) => {
    expect( await fetchExpectedSpecies( [second], [3] ) ).toEqual( [5] );
  } );

  it( "has no count when one of the taxa isn't in the file", async ( ) => {
    expect( await fetchExpectedSpecies( [second], [3, 12345] ) ).toBeNull( );
  } );
} );
