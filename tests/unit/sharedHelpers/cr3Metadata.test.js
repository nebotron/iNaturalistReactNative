import { isCanonRawUri, readCr3FocusDistance } from "sharedHelpers/cr3Metadata";

/* eslint-disable no-bitwise -- building a binary file byte by byte */

// A CR3 built byte by byte, so the parser is exercised end to end without
// shipping a 30MB camera file in the repo: a Canon uuid box whose CMT3 TIFF
// block holds the MakerNote ShotInfo.
const ascii = text => [...text].map( character => character.charCodeAt( 0 ) );
const u32be = value => [
  ( value >>> 24 ) & 255, ( value >>> 16 ) & 255, ( value >>> 8 ) & 255, value & 255,
];
const u16le = value => [value & 255, ( value >>> 8 ) & 255];
const u32le = value => [
  value & 255, ( value >>> 8 ) & 255, ( value >>> 16 ) & 255, ( value >>> 24 ) & 255,
];
const box = ( type, payload ) => [...u32be( payload.length + 8 ), ...ascii( type ), ...payload];
const toBinaryString = bytes => bytes.map( byte => String.fromCharCode( byte ) ).join( "" );

// entries: [tag, type, count, payloadBytes]
function tiffBlock( entries ) {
  const header = [...ascii( "II*\0" ), ...u32le( 8 )];
  const ifd = [...u16le( entries.length )];
  const tail = [];
  const dataStart = 8 + 2 + ( 12 * entries.length ) + 4;
  entries.forEach( ( [tag, type, count, payload] ) => {
    ifd.push( ...u16le( tag ), ...u16le( type ), ...u32le( count ) );
    if ( payload.length <= 4 ) {
      ifd.push( ...payload, ...new Array( 4 - payload.length ).fill( 0 ) );
    } else {
      ifd.push( ...u32le( dataStart + tail.length ) );
      tail.push( ...payload );
    }
  } );
  ifd.push( ...u32le( 0 ) );
  return [...header, ...ifd, ...tail];
}

// ShotInfo with the focus distance range at int16 indexes 19 and 20, in cm.
const shotInfo = ( upper, lower ) => {
  const values = new Array( 34 ).fill( 0 );
  values[0] = 68;
  values[19] = upper;
  values[20] = lower;
  return values.flatMap( u16le );
};

function buildCr3( upper, lower ) {
  const cmt3 = tiffBlock( [[0x0004, 3, 34, shotInfo( upper, lower )]] );
  const uuidPayload = [
    ...ascii( "\x85\xc0\xb6\x87\x82\x0f\x11\xe0\x81\x11\xf4\xceF+jH" ),
    ...box( "CMT1", tiffBlock( [] ) ),
    ...box( "CMT3", cmt3 ),
  ];
  const ftyp = box( "ftyp", ascii( "crx isom" ) );
  return [...ftyp, ...box( "moov", box( "uuid", uuidPayload ) )];
}

const readerFor = bytes => {
  const data = toBinaryString( bytes );
  return [( length, position ) => Promise.resolve(
    data.slice( position, position + length ),
  ), data.length];
};

describe( "isCanonRawUri", ( ) => {
  it( "recognises Canon raw files and nothing else", ( ) => {
    expect( isCanonRawUri( "file:///gallery/3S1A6473.CR3" ) ).toBe( true );
    expect( isCanonRawUri( "/gallery/img.cr2" ) ).toBe( true );
    expect( isCanonRawUri( "file:///photoUploads/IMG_1.jpg" ) ).toBe( false );
    expect( isCanonRawUri( "ph://ABC-123" ) ).toBe( false );
    expect( isCanonRawUri( undefined ) ).toBe( false );
  } );
} );

describe( "readCr3FocusDistance", ( ) => {
  it( "reads the middle of the MakerNote's focus distance range in metres", async ( ) => {
    expect( await readCr3FocusDistance( ...readerFor( buildCr3( 300, 100 ) ) ) ).toBe( 2 );
  } );

  it( "returns null for an unknown or infinite distance", async ( ) => {
    expect( await readCr3FocusDistance( ...readerFor( buildCr3( 0, 100 ) ) ) ).toBeNull( );
    expect( await readCr3FocusDistance( ...readerFor( buildCr3( 0xffff, 100 ) ) ) ).toBeNull( );
  } );

  it( "returns null for something that isn't a CR3", async ( ) => {
    const notACr3 = ( length, position ) => Promise.resolve(
      "not a raw file at all".slice( position, position + length ),
    );
    expect( await readCr3FocusDistance( notACr3, 21 ) ).toBeNull( );
  } );
} );
