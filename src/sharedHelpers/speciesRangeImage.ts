/* eslint-disable no-bitwise */

// Unpacks one species' range from species_ranges.bin into a PNG the map can
// show. Imports nothing, so scripts/species_range/pack_ranges.js can check
// every range it packs with the same code the app runs.
//
// A range is a yes or no for each pixel of land in its box, row by row, held by
// an adaptive binary range coder (LZMA's): each pixel's odds come from the 11
// already read around it, and shift with every pixel read. Water is never in a
// range, so it isn't stored. That takes about a third of what a PNG each did.

// Red, green, blue and alpha of the shading on the map. Magenta, as neither the
// map, satellite photos nor the observations drawn over it have much of it.
export const RANGE_COLOR = [200, 0, 140, 153];

export const CONTEXTS = 2048;
const PROB_BITS = 12;
const PROB_ONE = 1 << PROB_BITS;
const ADAPT_SHIFT = 5;
const MIN_PROB = 16;
const TOP = 2 ** 24;

export interface RangeBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface RangeTables {
  // Odds of a pixel outside the range that each image starts from, of 4096
  startProbs: Uint16Array;
  // One bit per pixel of the full image, rows padded to whole bytes
  land: Uint8Array;
  worldWidth: number;
}

// The odds after coding a pixel that was in the range (1) or not (0)
export const adapt = ( prob: number, bit: number ) => ( bit
  ? Math.max( MIN_PROB, prob - ( prob >> ADAPT_SHIFT ) )
  : Math.min( PROB_ONE - MIN_PROB, prob + ( ( PROB_ONE - prob ) >> ADAPT_SHIFT ) ) );

// Calls `code` for each land pixel of the box, in order, with the context it's
// coded in, and returns the pixels as PNG scanlines: a filter byte (none), then
// a bit per pixel.
export const codePixels = (
  box: RangeBox,
  { land, worldWidth }: Pick<RangeTables, "land" | "worldWidth">,
  code: ( context: number, x: number, y: number ) => number,
): Uint8Array => {
  const { width, height } = box;
  const landStride = ( worldWidth + 7 ) >> 3;
  const stride = 1 + ( ( width + 7 ) >> 3 );
  const lines = new Uint8Array( stride * height );
  // The two rows above, with room for the pixels past the right edge
  let above = new Uint8Array( width + 2 );
  let above2 = new Uint8Array( width + 2 );
  let row = new Uint8Array( width + 2 );
  for ( let y = 0; y < height; y += 1 ) {
    const landRow = ( box.top + y ) * landStride;
    const line = y * stride + 1;
    let before = 0;
    let window = ( above[0] << 1 ) | above[1];
    let window2 = above2[0];
    for ( let x = 0; x < width; x += 1 ) {
      window = ( ( window << 1 ) | above[x + 2] ) & 31;
      window2 = ( ( window2 << 1 ) | above2[x + 1] ) & 7;
      const worldX = box.left + x;
      let bit = 0;
      if ( ( land[landRow + ( worldX >> 3 )] >> ( 7 - ( worldX & 7 ) ) ) & 1 ) {
        bit = code( before | ( window << 3 ) | ( window2 << 8 ), x, y );
        if ( bit ) lines[line + ( x >> 3 )] |= 128 >> ( x & 7 );
      }
      row[x] = bit;
      before = ( ( before << 1 ) | bit ) & 7;
    }
    const oldest = above2;
    above2 = above;
    above = row;
    row = oldest;
  }
  return lines;
};

export const unpackRange = (
  packed: Uint8Array,
  box: RangeBox,
  tables: RangeTables,
): Uint8Array => {
  const probs = tables.startProbs.slice( );
  let position = 0;
  // Zeros at the end aren't stored
  const nextByte = ( ) => {
    const byte = position < packed.length
      ? packed[position]
      : 0;
    position += 1;
    return byte;
  };
  let range = 0xffffffff;
  let value = 0;
  for ( let i = 0; i < 4; i += 1 ) value = value * 256 + nextByte( );
  return codePixels( box, tables, context => {
    const prob = probs[context];
    const bound = ( range >>> PROB_BITS ) * prob;
    const bit = value < bound
      ? 0
      : 1;
    if ( bit ) {
      value -= bound;
      range -= bound;
    } else {
      range = bound;
    }
    probs[context] = adapt( prob, bit );
    while ( range < TOP ) {
      range *= 256;
      value = value * 256 + nextByte( );
    }
    return bit;
  } );
};

let crcTable: Uint32Array | null = null;
const crc32 = ( bytes: Uint8Array, from: number, to: number ) => {
  crcTable ||= Uint32Array.from( { length: 256 }, ( _, n ) => {
    let c = n;
    for ( let k = 0; k < 8; k += 1 ) {
      c = c & 1
        ? 0xedb88320 ^ ( c >>> 1 )
        : c >>> 1;
    }
    return c;
  } );
  let crc = 0xffffffff;
  for ( let i = from; i < to; i += 1 ) crc = crcTable[( crc ^ bytes[i] ) & 255] ^ ( crc >>> 8 );
  return ( crc ^ 0xffffffff ) >>> 0;
};

const adler32 = ( bytes: Uint8Array ) => {
  let a = 1;
  let b = 0;
  for ( let i = 0; i < bytes.length; i += 1 ) {
    a = ( a + bytes[i] ) % 65521;
    b = ( b + a ) % 65521;
  }
  return b * 65536 + a;
};

const MAX_STORED_BLOCK = 65535;

// A PNG of the scanlines, uncompressed, transparent where a bit is 0 and
// `color` (red, green, blue, alpha) where it's 1
export const pngFromScanlines = (
  lines: Uint8Array,
  { width, height }: Pick<RangeBox, "width" | "height">,
  color: ArrayLike<number>,
): Uint8Array => {
  const blocks = Math.ceil( lines.length / MAX_STORED_BLOCK );
  const zlibLength = 2 + blocks * 5 + lines.length + 4;
  // Signature; then 12 bytes around each of IHDR, PLTE, tRNS, IDAT and IEND
  const png = new Uint8Array( 8 + 5 * 12 + 13 + 6 + 2 + zlibLength );
  let position = 0;
  const put = ( ...bytes: number[] ) => {
    png.set( bytes, position );
    position += bytes.length;
  };
  const putU32 = ( n: number ) => put( n >>> 24, ( n >>> 16 ) & 255, ( n >>> 8 ) & 255, n & 255 );
  const chunk = ( type: string, length: number, putData: ( ) => void ) => {
    putU32( length );
    const start = position;
    put( ...[...type].map( char => char.charCodeAt( 0 ) ) );
    putData( );
    putU32( crc32( png, start, position ) );
  };
  put( 137, 80, 78, 71, 13, 10, 26, 10 );
  chunk( "IHDR", 13, ( ) => {
    putU32( width );
    putU32( height );
    // 1 bit per pixel, looked up in the palette
    put( 1, 3, 0, 0, 0 );
  } );
  chunk( "PLTE", 6, ( ) => put( 0, 0, 0, color[0], color[1], color[2] ) );
  chunk( "tRNS", 2, ( ) => put( 0, color[3] ) );
  chunk( "IDAT", zlibLength, ( ) => {
    put( 0x78, 0x01 );
    for ( let from = 0; from < lines.length; from += MAX_STORED_BLOCK ) {
      const block = lines.subarray( from, from + MAX_STORED_BLOCK );
      const { length } = block;
      const isLast = from + length === lines.length;
      put(
        isLast
          ? 1
          : 0,
        length & 255,
        length >> 8,
        ~length & 255,
        ( ~length >> 8 ) & 255,
      );
      png.set( block, position );
      position += length;
    }
    putU32( adler32( lines ) );
  } );
  chunk( "IEND", 0, ( ) => undefined );
  return png;
};
