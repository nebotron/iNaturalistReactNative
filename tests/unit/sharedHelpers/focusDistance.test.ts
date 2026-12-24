import { read, stat } from "@dr.pogodin/react-native-fs";
import {
  readAppleFocusInfo,
  readFocusDistanceFromFile,
  readJpegFocusDistance,
} from "sharedHelpers/focusDistance";

/* eslint-disable no-bitwise -- building binary fixture bytes */
// A minimal little-endian Canon TIFF block: IFD0 -> Exif IFD -> MakerNote ->
// ShotInfo, with the focus distance range at indexes 19/20.
const canonTiff = ( upper: number, lower: number ): number[] => {
  const tiff: number[] = [];
  const u16 = ( v: number ) => tiff.push( v & 0xff, ( v >> 8 ) & 0xff );
  const u32 = ( v: number ) => { u16( v & 0xffff ); u16( v >>> 16 ); };
  const entry = ( tag: number, type: number, count: number, value: number ) => {
    u16( tag ); u16( type ); u32( count ); u32( value );
  };
  tiff.push( 0x49, 0x49 ); u16( 42 ); u32( 8 );
  u16( 1 ); entry( 0x8769, 4, 1, 26 ); u32( 0 ); // IFD0 at 8, ends at 26
  u16( 1 ); entry( 0x927c, 7, 30, 44 ); u32( 0 ); // Exif IFD at 26, ends at 44
  u16( 1 ); entry( 0x0004, 3, 34, 62 ); u32( 0 ); // MakerNote at 44, ends at 62
  for ( let i = 0; i < 34; i += 1 ) {
    let value = 0;
    if ( i === 19 ) value = upper;
    if ( i === 20 ) value = lower;
    u16( value );
  }
  return tiff;
};

// The same Canon block with each part in a chosen byte order: the TIFF
// itself, and the MakerNote (which a rewrite can leave in its original order).
// `shotInfoSize` is ShotInfo's first value, its size in bytes on a real Canon.
const orderedCanonTiff = (
  little: boolean,
  makerLittle: boolean,
  shotInfoSize: number,
): number[] => {
  const tiff: number[] = [];
  const u16 = ( v: number, le = little ) => tiff.push( ...( le
    ? [v & 0xff, ( v >> 8 ) & 0xff]
    : [( v >> 8 ) & 0xff, v & 0xff] ) );
  const u32 = ( v: number, le = little ) => ( le
    ? [u16( v & 0xffff, le ), u16( v >>> 16, le )]
    : [u16( v >>> 16, le ), u16( v & 0xffff, le )] );
  const entry = ( tag: number, type: number, count: number, value: number, le = little ) => {
    u16( tag, le ); u16( type, le ); u32( count, le ); u32( value, le );
  };
  tiff.push( ...( little
    ? [0x49, 0x49]
    : [0x4d, 0x4d] ) ); u16( 42 ); u32( 8 );
  u16( 1 ); entry( 0x8769, 4, 1, 26 ); u32( 0 );
  u16( 1 ); entry( 0x927c, 7, 30, 44 ); u32( 0 );
  u16( 1, makerLittle ); entry( 0x0004, 3, 34, 62, makerLittle ); u32( 0, makerLittle );
  for ( let i = 0; i < 34; i += 1 ) {
    let value = 0;
    if ( i === 0 ) value = shotInfoSize;
    if ( i === 19 ) value = 664;
    if ( i === 20 ) value = 742;
    u16( value, makerLittle );
  }
  return tiff;
};

// A big-endian iPhone TIFF block: IFD0 -> Exif IFD -> an Apple maker note
// ("Apple iOS\0", version, "MM", then an IFD whose offsets count from the
// maker note's start).
const appleTiff = ( ): number[] => {
  const be = ( v: number, size: number ) => Array.from(
    { length: size },
    ( _, i ) => ( v >>> ( 8 * ( size - 1 - i ) ) ) & 0xff,
  );
  const entry = ( tag: number, type: number, count: number, value: number ) => [
    ...be( tag, 2 ), ...be( type, 2 ), ...be( count, 4 ), ...be( value >>> 0, 4 ),
  ];
  const tags = 5;
  const ifdEnd = 14 + 2 + ( 12 * tags ) + 4;
  const maker = [
    ...[..."Apple iOS"].map( c => c.charCodeAt( 0 ) ), 0, 0, 1, 0x4d, 0x4d,
    ...be( tags, 2 ),
    ...entry( 0x0001, 9, 1, 16 ),
    ...entry( 0x000c, 10, 2, ifdEnd ),
    ...entry( 0x002f, 9, 1, 56 ),
    ...entry( 0x0038, 9, 1, 383 ),
    ...entry( 0x003d, 9, 1, 92 ),
    ...be( 0, 4 ),
    // 1.1328125 and 0.359375
    ...be( 145, 4 ), ...be( 128, 4 ), ...be( 46, 4 ), ...be( 128, 4 ),
  ];
  return [
    0x4d, 0x4d, ...be( 42, 2 ), ...be( 8, 4 ),
    ...be( 1, 2 ), ...entry( 0x8769, 4, 1, 26 ), ...be( 0, 4 ),
    ...be( 1, 2 ), ...entry( 0x927c, 7, maker.length, 44 ), ...be( 0, 4 ),
    ...maker,
  ];
};

const jpegWith = ( tiff: number[] ): string => {
  const app1 = [..."Exif\0\0"].map( c => c.charCodeAt( 0 ) ).concat( tiff );
  const length = app1.length + 2;
  return String.fromCharCode(
    ...[0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 0xff, ...app1, 0xff, 0xda],
  );
};

const ascii = ( text: string ) => [...text].map( c => c.charCodeAt( 0 ) );

// SOI, then APP1 holding the TIFF block.
const canonJpeg = ( upper: number, lower: number ): string => {
  const app1 = ascii( "Exif\0\0" ).concat( canonTiff( upper, lower ) );
  const length = app1.length + 2;
  const bytes = [0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 0xff, ...app1, 0xff, 0xda];
  return String.fromCharCode( ...bytes );
};

// A minimal HEIF: ftyp, then a meta box whose iinf and iloc place an Exif item
// right after it. gap puts a free box of that size between ftyp and meta.
const canonHeif = ( upper: number, lower: number, gap = 0 ): string => {
  const be = ( v: number, size: number ) => Array.from(
    { length: size },
    ( _, i ) => ( v >>> ( 8 * ( size - 1 - i ) ) ) & 0xff,
  );
  const box = ( type: string, payload: number[] ) => [
    ...be( payload.length + 8, 4 ), ...ascii( type ), ...payload,
  ];
  const ftyp = box( "ftyp", ascii( "heix\0\0\0\0mif1heix" ) );
  const infe = box( "infe", [2, 0, 0, 0, ...be( 1, 2 ), 0, 0, ...ascii( "Exif" )] );
  const iinf = box( "iinf", [0, 0, 0, 0, ...be( 1, 2 ), ...infe] );
  const exif = [...be( 6, 4 ), ...ascii( "Exif\0\0" ), ...canonTiff( upper, lower )];
  const ilocSize = 8 + 4 + 2 + 2 + 2 + 2 + 2 + 4 + 4;
  const metaSize = 8 + 4 + iinf.length + ilocSize;
  const offset = ftyp.length + gap + metaSize;
  const iloc = box( "iloc", [
    0, 0, 0, 0, 0x44, 0x00, ...be( 1, 2 ), ...be( 1, 2 ), 0, 0, ...be( 1, 2 ),
    ...be( offset, 4 ), ...be( exif.length, 4 ),
  ] );
  const meta = box( "meta", [0, 0, 0, 0, ...iinf, ...iloc] );
  const free = gap > 0
    ? box( "free", new Array( gap - 8 ).fill( 0 ) )
    : [];
  return String.fromCharCode( ...ftyp, ...free, ...meta, ...exif );
};

const reader = ( data: string ) => async ( length: number, position: number ) => (
  data.slice( position, position + length )
);

describe( "readJpegFocusDistance", ( ) => {
  it( "returns the middle of Canon's focus distance range in metres", async ( ) => {
    const data = canonJpeg( 664, 742 );
    expect( await readJpegFocusDistance( reader( data ), data.length ) ).toBeCloseTo( 7.03 );
  } );

  it( "returns null for an infinite or unknown distance", async ( ) => {
    const infinite = canonJpeg( 0xffff, 5000 );
    expect( await readJpegFocusDistance( reader( infinite ), infinite.length ) ).toBeNull( );
    const unknown = canonJpeg( 0, 0 );
    expect( await readJpegFocusDistance( reader( unknown ), unknown.length ) ).toBeNull( );
  } );

  it( "reads the distance from a Canon HEIF's Exif item", async ( ) => {
    const data = canonHeif( 664, 742 );
    expect( await readJpegFocusDistance( reader( data ), data.length ) ).toBeCloseTo( 7.03 );
  } );

  it( "reads a Canon block stored big-endian", async ( ) => {
    const data = jpegWith( orderedCanonTiff( false, false, 0 ) );
    expect( await readJpegFocusDistance( reader( data ), data.length ) ).toBeCloseTo( 7.03 );
  } );

  it( "reads a little-endian MakerNote left in a big-endian rewrite", async ( ) => {
    const data = jpegWith( orderedCanonTiff( false, true, 68 ) );
    expect( await readJpegFocusDistance( reader( data ), data.length ) ).toBeCloseTo( 7.03 );
  } );

  it( "doesn't believe the other byte order without ShotInfo's size", async ( ) => {
    const data = jpegWith( orderedCanonTiff( false, true, 0 ) );
    let reason = "";
    expect( await readJpegFocusDistance( reader( data ), data.length, miss => {
      reason = miss;
    } ) ).toBeNull( );
    expect( reason ).toBe( "no_shot_info" );
  } );

  it( "reads only the start of a file whose tags are there", async ( ) => {
    const data = canonJpeg( 664, 742 ) + "x".repeat( 200 * 1024 );
    const readSlice = jest.fn( reader( data ) );
    expect( await readJpegFocusDistance( readSlice, data.length ) ).toBeCloseTo( 7.03 );
    expect( readSlice.mock.calls ).toEqual( [[16 * 1024, 0]] );
  } );

  // A JPEG with a segment ahead of the Exif one, and the rest of a photo after
  const jpegWithExifAt = ( exifStart: number ) => {
    const jpeg = canonJpeg( 664, 742 );
    const segmentLength = exifStart - 4;
    return `${jpeg.slice( 0, 2 )}${String.fromCharCode(
      0xff,
      0xe2,
      segmentLength >> 8,
      segmentLength & 0xff,
    )}${"\0".repeat( segmentLength - 2 )}${jpeg.slice( 2 )}${"x".repeat( 200 * 1024 )}`;
  };

  it( "reads on when the Exif segment starts past the first read", async ( ) => {
    const data = jpegWithExifAt( 40 * 1024 );
    const misses: string[] = [];
    expect( await readJpegFocusDistance( reader( data ), data.length, reason => {
      misses.push( reason );
    } ) ).toBeCloseTo( 7.03 );
    expect( misses ).toEqual( [] );
  } );

  it( "reads on wherever the first read cuts the tags off", async ( ) => {
    const exifLength = canonJpeg( 664, 742 ).length;
    for ( let cut = 0; cut <= exifLength; cut += 1 ) {
      const data = jpegWithExifAt( 16 * 1024 - cut );
      // eslint-disable-next-line no-await-in-loop
      expect( await readJpegFocusDistance( reader( data ), data.length ) ).toBeCloseTo( 7.03 );
    }
  } );

  it( "reads on when a HEIF's meta box runs past the first read", async ( ) => {
    const data = canonHeif( 664, 742, 20 * 1024 );
    expect( await readJpegFocusDistance( reader( data ), data.length ) ).toBeCloseTo( 7.03 );
  } );

  it( "gives no distance for an iPhone photo", async ( ) => {
    const data = jpegWith( appleTiff( ) );
    let reason = "";
    expect( await readJpegFocusDistance( reader( data ), data.length, miss => {
      reason = miss;
    } ) ).toBeNull( );
    expect( reason ).toBe( "apple_makernote" );
  } );
} );

describe( "readAppleFocusInfo", ( ) => {
  it( "reads the focus fields of an iPhone's maker note", async ( ) => {
    const data = jpegWith( appleTiff( ) );
    expect( await readAppleFocusInfo( reader( data ), data.length ) ).toEqual( {
      makerNoteVersion: 16,
      focusDistanceRange: [1.1328125, 0.359375],
      focusPosition: 56,
      afMeasuredDepth: 383,
      afConfidence: 92,
    } );
  } );

  it( "returns null for a photo without an Apple maker note", async ( ) => {
    const data = canonJpeg( 664, 742 );
    expect( await readAppleFocusInfo( reader( data ), data.length ) ).toBeNull( );
  } );
} );

describe( "readFocusDistanceFromFile", ( ) => {
  const useFile = ( data: string, mtime: number ) => {
    ( stat as jest.Mock ).mockResolvedValue( { size: data.length, mtime: new Date( mtime ) } );
    ( read as jest.Mock ).mockReset( );
    ( read as jest.Mock ).mockImplementation( ( _path, length, position ) => (
      reader( data )( length, position )
    ) );
  };

  it( "reads a file once until it changes", async ( ) => {
    useFile( canonJpeg( 664, 742 ), 1000 );
    expect( await readFocusDistanceFromFile( "file:///photo.jpg" ) ).toBeCloseTo( 7.03 );
    expect( await readFocusDistanceFromFile( "/photo.jpg" ) ).toBeCloseTo( 7.03 );
    expect( read ).toHaveBeenCalledTimes( 1 );

    useFile( canonJpeg( 100, 200 ), 2000 );
    expect( await readFocusDistanceFromFile( "file:///photo.jpg" ) ).toBeCloseTo( 1.5 );
  } );

  it( "says why each time there's no distance", async ( ) => {
    useFile( jpegWith( appleTiff( ) ), 1000 );
    const onMiss = jest.fn( );
    await readFocusDistanceFromFile( "file:///iphone.jpg", onMiss );
    await readFocusDistanceFromFile( "file:///iphone.jpg", onMiss );
    expect( onMiss.mock.calls ).toEqual( [["apple_makernote"], ["apple_makernote"]] );
  } );
} );
