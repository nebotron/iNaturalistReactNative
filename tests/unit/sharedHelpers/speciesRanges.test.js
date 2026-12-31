import { read } from "@dr.pogodin/react-native-fs";
import { Platform } from "react-native";
import { RANGE_COLOR } from "sharedHelpers/speciesRangeImage";
import zlib from "zlib";

import packRanges from "../../../scripts/species_range/pack_ranges";

const NUM_SPECIES = 300;
const WORLD_WIDTH = 900;
const WORLD_HEIGHT = 606;
const COLOR = [106, 76, 226];
const ALPHA = 90;
const BOX = {
  left: 100, top: 0, width: 50, height: WORLD_HEIGHT,
};
const STRIDE = 1 + Math.ceil( BOX.width / 8 );

const chunk = ( type, data ) => {
  const length = Buffer.alloc( 4 );
  length.writeUInt32BE( data.length );
  // The packer doesn't look at the checksum
  return Buffer.concat( [length, Buffer.from( type ), data, Buffer.alloc( 4 )] );
};

// The scanlines of species i's image: a blob that differs for each, its rows
// starting with PNG's filter byte
const linesOf = i => {
  const lines = Buffer.alloc( STRIDE * BOX.height );
  for ( let y = 0; y < BOX.height; y += 1 ) {
    for ( let x = 0; x < BOX.width; x += 1 ) {
      const wide = 5 + ( ( i * 7 + Math.floor( y / 9 ) ) % 40 );
      if ( x < wide && ( x * y + i ) % 11 ) {
        // eslint-disable-next-line no-bitwise
        lines[y * STRIDE + 1 + ( x >> 3 )] |= 128 >> ( x % 8 );
      }
    }
  }
  return lines;
};

// What export_app.py writes: taxa 10, 20, ... each with an image at column 100,
// row 0, 50 wide and 606 tall
const makePngFile = ( ) => {
  const header = Buffer.alloc( 20 );
  header.write( "SRNG" );
  [NUM_SPECIES, WORLD_WIDTH, WORLD_HEIGHT, 8375]
    .forEach( ( v, i ) => header.writeUInt32LE( v, 4 + i * 4 ) );
  const index = Buffer.alloc( 20 * NUM_SPECIES );
  const images = [];
  let offset = header.length + index.length;
  for ( let i = 0; i < NUM_SPECIES; i += 1 ) {
    const image = Buffer.concat( [
      Buffer.alloc( 8 ),
      chunk( "PLTE", Buffer.from( [0, 0, 0, ...COLOR] ) ),
      chunk( "tRNS", Buffer.from( [0, ALPHA] ) ),
      chunk( "IDAT", zlib.deflateSync( linesOf( i ) ) ),
    ] );
    index.writeUInt32LE( ( i + 1 ) * 10, i * 20 );
    index.writeUInt32LE( offset, i * 20 + 4 );
    index.writeUInt32LE( image.length, i * 20 + 8 );
    [BOX.left, BOX.top, BOX.width, BOX.height]
      .forEach( ( v, j ) => index.writeUInt16LE( v, i * 20 + 12 + j * 2 ) );
    offset += image.length;
    images.push( image );
  }
  return Buffer.concat( [header, index, ...images] );
};

// A PNG's chunks by type, each checked against its checksum
const readPng = uri => {
  const png = Buffer.from( uri.replace( "data:image/png;base64,", "" ), "base64" );
  expect( png.subarray( 0, 8 ).toString( "latin1" ) ).toBe( "\x89PNG\r\n\x1a\n" );
  const chunks = {};
  for ( let at = 8; at < png.length; ) {
    const end = at + 8 + png.readUInt32BE( at );
    expect( png.readUInt32BE( end ) ).toBe( zlib.crc32( png.subarray( at + 4, end ) ) );
    chunks[png.toString( "latin1", at + 4, at + 8 )] = png.subarray( at + 8, end );
    at = end + 4;
  }
  return chunks;
};

describe( "fetchSpeciesRange", ( ) => {
  const file = packRanges( makePngFile( ) );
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

  it.each( [1, 2, 64, 65, 150, 299, 300] )( "draws the range of species %i", async nth => {
    const { uri } = await fetchSpeciesRange( nth * 10 );
    const {
      IHDR, PLTE, tRNS, IDAT,
    } = readPng( uri );
    expect( [IHDR.readUInt32BE( 0 ), IHDR.readUInt32BE( 4 )] ).toEqual( [BOX.width, BOX.height] );
    // 1 bit per pixel, from a palette
    expect( [...IHDR.subarray( 8 )] ).toEqual( [1, 3, 0, 0, 0] );
    expect( [...PLTE] ).toEqual( [0, 0, 0, ...RANGE_COLOR.slice( 0, 3 )] );
    expect( [...tRNS] ).toEqual( [0, RANGE_COLOR[3]] );
    expect( zlib.inflateSync( IDAT ).equals( linesOf( nth - 1 ) ) ).toBe( true );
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

  it( "tells whether two ranges have a place in common", async ( ) => {
    // eslint-disable-next-line global-require
    const { fetchRangePixels, rangesOverlap } = require( "sharedHelpers/speciesRanges" );
    const [a, b] = await Promise.all( [fetchRangePixels( 10 ), fetchRangePixels( 20 )] );
    expect( rangesOverlap( a, b ) ).toBe( true );
    const moved = left => ( { ...b, box: { ...b.box, left } } );
    expect( rangesOverlap( a, moved( BOX.left + BOX.width ) ) ).toBe( false );
    // The boxes overlap here, but only where a has nothing
    expect( rangesOverlap( a, moved( BOX.left + 46 ) ) ).toBe( false );
    expect( rangesOverlap( moved( BOX.left + 46 ), a ) ).toBe( false );
    // One range starts partway through the other's bytes
    expect( rangesOverlap( a, moved( BOX.left + 3 ) ) ).toBe( true );
  } );

  it( "has no range on Android, where the file isn't in the app", async ( ) => {
    Platform.OS = "android";
    expect( await fetchSpeciesRange( 10 ) ).toBeNull( );
    expect( read ).not.toHaveBeenCalled( );
  } );
} );
