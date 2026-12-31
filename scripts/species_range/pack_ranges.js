#!/usr/bin/env node
/* eslint-disable no-bitwise, no-console */
// Packs the PNGs export_app.py draws into the file the app ships, about a third
// of the size, and checks that the app's own code unpacks every one unchanged.
//
// Usage: node pack_ranges.js species_range_pngs.bin species_ranges.bin
//
// Layout, little-endian:
//   "SRN2", uint32 species count n, width and height of the full image, 100 x
//     the latitude of its top edge, then a color the app ignores
//     (RANGE_COLOR in speciesRangeImage.ts)
//   2048 uint16: the odds every range starts from (speciesRangeImage.ts)
//   the land, 1 bit per pixel of the full image, rows padded to whole bytes
//   n rows as in the PNGs' file: taxon id, file offset, byte length,
//     left | top << 16, width | height << 16
//   the packed ranges
const fs = require( "fs" );
const zlib = require( "zlib" );
// Run by Node itself, which has no aliases and needs the extension
/* eslint-disable import/extensions, module-resolver/use-alias */
const {
  adapt, codePixels, CONTEXTS, unpackRange,
} = require( "../../src/sharedHelpers/speciesRangeImage.ts" );
/* eslint-enable import/extensions, module-resolver/use-alias */

const HEADER_BYTES = 20;
const PACKED_HEADER_BYTES = 24;
const ROW_BYTES = 20;

const readChunks = png => {
  const chunks = {};
  for ( let at = 8; at < png.length; ) {
    const length = png.readUInt32BE( at );
    chunks[png.toString( "latin1", at + 4, at + 8 )] = png.subarray( at + 8, at + 8 + length );
    at += 12 + length;
  }
  return chunks;
};

// A PNG's scanlines, with filter "up" (the only one export_app.py uses) undone
const scanlines = ( png, { width, height } ) => {
  const lines = Buffer.from( zlib.inflateSync( readChunks( png ).IDAT ) );
  const stride = 1 + ( ( width + 7 ) >> 3 );
  if ( lines.length !== stride * height ) throw new Error( "Unexpected image size" );
  for ( let y = 0; y < height; y += 1 ) {
    const filter = lines[y * stride];
    if ( filter !== 0 && filter !== 2 ) throw new Error( `Unexpected PNG filter ${filter}` );
    lines[y * stride] = 0;
    if ( filter === 2 && y > 0 ) {
      for ( let i = y * stride + 1; i < ( y + 1 ) * stride; i += 1 ) lines[i] += lines[i - stride];
    }
  }
  return lines;
};

const bitAt = ( lines, width ) => {
  const stride = 1 + ( ( width + 7 ) >> 3 );
  return ( x, y ) => ( lines[y * stride + 1 + ( x >> 3 )] >> ( 7 - ( x & 7 ) ) ) & 1;
};

const packRange = ( lines, box, tables ) => {
  const probs = tables.startProbs.slice( );
  const pixel = bitAt( lines, box.width );
  const out = [];
  let low = 0;
  let range = 0xffffffff;
  // Bytes a carry could still change: `cache`, then `pending` - 1 of 0xff
  let cache = 0;
  let pending = 1;
  const shiftLow = ( ) => {
    if ( low < 0xff000000 || low >= 2 ** 32 ) {
      const carry = low >= 2 ** 32
        ? 1
        : 0;
      for ( let byte = cache; pending > 0; pending -= 1 ) {
        out.push( ( byte + carry ) & 255 );
        byte = 0xff;
      }
      cache = Math.floor( low / 2 ** 24 ) & 255;
    }
    pending += 1;
    low = ( low % ( 2 ** 24 ) ) * 256;
  };
  codePixels( box, tables, ( context, x, y ) => {
    const bit = pixel( x, y );
    const bound = ( range >>> 12 ) * probs[context];
    if ( bit ) {
      low += bound;
      range -= bound;
    } else {
      range = bound;
    }
    probs[context] = adapt( probs[context], bit );
    while ( range < 2 ** 24 ) {
      range *= 256;
      shiftLow( );
    }
    return bit;
  } );
  for ( let i = 0; i < 5; i += 1 ) shiftLow( );
  // The first byte is always 0, and the reader takes missing bytes as 0
  let end = out.length;
  while ( end > 1 && out[end - 1] === 0 ) end -= 1;
  return Buffer.from( out.slice( 1, end ) );
};

const packRanges = file => {
  if ( file.toString( "latin1", 0, 4 ) !== "SRNG" ) throw new Error( "Not export_app.py's file" );
  const count = file.readUInt32LE( 4 );
  const worldWidth = file.readUInt32LE( 8 );
  const worldHeight = file.readUInt32LE( 12 );
  const images = Array.from( { length: count }, ( _, i ) => {
    const row = HEADER_BYTES + i * ROW_BYTES;
    const offset = file.readUInt32LE( row + 4 );
    const [left, top, width, height] = [12, 14, 16, 18].map( at => file.readUInt16LE( row + at ) );
    return {
      box: {
        left, top, width, height,
      },
      png: file.subarray( offset, offset + file.readUInt32LE( row + 8 ) ),
      taxonId: file.readUInt32LE( row ),
    };
  } );
  const { PLTE, tRNS } = readChunks( images[0].png );
  const sameColor = ( { png } ) => {
    const chunks = readChunks( png );
    return chunks.PLTE.equals( PLTE ) && chunks.tRNS.equals( tRNS );
  };
  if ( !images.every( sameColor ) ) throw new Error( "Ranges in different colors" );

  // Land is wherever any species occurs
  const landStride = ( worldWidth + 7 ) >> 3;
  const land = new Uint8Array( landStride * worldHeight );
  images.forEach( ( { box, png } ) => {
    const pixel = bitAt( scanlines( png, box ), box.width );
    for ( let y = 0; y < box.height; y += 1 ) {
      for ( let x = 0; x < box.width; x += 1 ) {
        const worldX = box.left + x;
        if ( pixel( x, y ) ) {
          land[( box.top + y ) * landStride + ( worldX >> 3 )] |= 128 >> ( worldX & 7 );
        }
      }
    }
  } );

  const outside = new Float64Array( CONTEXTS ).fill( 0.4 );
  const inside = new Float64Array( CONTEXTS ).fill( 0.4 );
  images.forEach( ( { box, png } ) => {
    const pixel = bitAt( scanlines( png, box ), box.width );
    codePixels( box, { land, worldWidth }, ( context, x, y ) => {
      const bit = pixel( x, y );
      if ( bit ) inside[context] += 1;
      else outside[context] += 1;
      return bit;
    } );
  } );
  const startProbs = Uint16Array.from( outside, ( n, i ) => Math.max(
    16,
    Math.min( 4080, Math.round( ( 4096 * n ) / ( n + inside[i] ) ) ),
  ) );
  const tables = { land, startProbs, worldWidth };

  const probBytes = Buffer.alloc( CONTEXTS * 2 );
  startProbs.forEach( ( prob, i ) => probBytes.writeUInt16LE( prob, i * 2 ) );
  const header = Buffer.alloc( PACKED_HEADER_BYTES );
  file.copy( header, 0, 0, HEADER_BYTES );
  header.write( "SRN2", "latin1" );
  header.set( [...PLTE.subarray( 3, 6 ), tRNS[1]], HEADER_BYTES );
  const index = Buffer.from( file.subarray( HEADER_BYTES, HEADER_BYTES + count * ROW_BYTES ) );
  let offset = header.length + probBytes.length + land.length + index.length;
  const packed = images.map( ( { box, png, taxonId }, i ) => {
    const lines = scanlines( png, box );
    const data = packRange( lines, box, tables );
    if ( !lines.equals( unpackRange( data, box, tables ) ) ) {
      throw new Error( `The range of taxon ${taxonId} doesn't unpack to the same image` );
    }
    index.writeUInt32LE( offset, i * ROW_BYTES + 4 );
    index.writeUInt32LE( data.length, i * ROW_BYTES + 8 );
    offset += data.length;
    return data;
  } );
  return Buffer.concat( [header, probBytes, land, index, ...packed] );
};

if ( require.main === module ) {
  const [input, output] = process.argv.slice( 2 );
  const file = fs.readFileSync( input );
  const packed = packRanges( file );
  fs.writeFileSync( output, packed );
  console.log(
    `${file.readUInt32LE( 4 )} ranges, all unpacked unchanged:`,
    `${( file.length / 1e6 ).toFixed( 2 )} MB -> ${( packed.length / 1e6 ).toFixed( 2 )} MB`,
  );
}

module.exports = packRanges;
