import { MainBundlePath } from "@dr.pogodin/react-native-fs";
import { Platform } from "react-native";
import { findTaxonRow, readFileBytes } from "sharedHelpers/bundledTable";
import type { Bytes } from "sharedHelpers/cr3Metadata";
import type { RangeBox, RangeTables } from "sharedHelpers/speciesRangeImage";
import {
  CONTEXTS,
  pngFromScanlines,
  RANGE_COLOR,
  unpackRange,
} from "sharedHelpers/speciesRangeImage";

// Where each species may occur, predicted by scripts/species_range. The file
// holds a ready-made Web Mercator image per species, so the app only looks up
// where the image is, unpacks it and hands it to the map. Only the parts needed
// are read. The layout is described in scripts/species_range/pack_ranges.js.
const RANGES_PATH = `${MainBundlePath}/species_ranges.bin`;
const HEADER_BYTES = 24;
const ROW_BYTES = 20;

export interface RangePixels {
  // PNG scanlines: a filter byte, then a bit per pixel
  lines: Uint8Array;
  box: RangeBox;
  // Width of the world in pixels, and the latitude the first row starts at
  worldWidth: number;
  north: number;
}

export interface SpeciesRange {
  uri: string;
  // [north, east], [south, west], as react-native-maps' Overlay takes them
  bounds: [[number, number], [number, number]];
  // Red, green, blue and alpha of the shading
  color: number[];
  // What the image was drawn from, for the detail drawn once zoomed in
  pixels: RangePixels;
}

const readBytes = ( length: number, position: number ) => (
  readFileBytes( RANGES_PATH, length, position )
);

const RAD = Math.PI / 180;
export const mercatorY = ( latitude: number ) => Math.log(
  Math.tan( ( Math.PI / 4 ) + ( ( latitude * RAD ) / 2 ) ),
);
export const latitudeAt = ( y: number ) => ( 2 * Math.atan( Math.exp( y ) ) - Math.PI / 2 ) / RAD;

const toUint8Array = ( bytes: Bytes ) => Uint8Array.from(
  { length: bytes.length },
  ( _, i ) => bytes.u8( i ),
);

const toBase64 = ( bytes: Uint8Array ) => {
  let binary = "";
  for ( let i = 0; i < bytes.length; i += 4096 ) {
    binary += String.fromCharCode( ...bytes.subarray( i, i + 4096 ) );
  }
  return global.btoa( binary );
};

interface Header {
  count: number;
  indexAt: number;
  landBytes: number;
  north: number;
  width: number;
}

let header: Promise<Header> | null = null;
const readHeader = ( ) => {
  header ||= readBytes( HEADER_BYTES, 0 ).then( bytes => {
    if ( bytes.text( 0, 4 ) !== "SRN2" ) throw new Error( "Not a species range file" );
    const width = bytes.u32le( 8 );
    const landBytes = Math.ceil( width / 8 ) * bytes.u32le( 12 );
    return {
      count: bytes.u32le( 4 ),
      indexAt: HEADER_BYTES + CONTEXTS * 2 + landBytes,
      landBytes,
      north: bytes.u32le( 16 ) / 100,
      width,
    };
  } ).catch( error => {
    header = null;
    throw error;
  } );
  return header;
};

// What unpacking any range takes, read with the first one shown (59 KB)
let tables: Promise<RangeTables> | null = null;
const readTables = ( { landBytes, width }: Header ) => {
  tables ||= readBytes( CONTEXTS * 2 + landBytes, HEADER_BYTES ).then( bytes => ( {
    startProbs: Uint16Array.from( { length: CONTEXTS }, ( _, i ) => bytes.u16le( i * 2 ) ),
    land: toUint8Array( bytes ).subarray( CONTEXTS * 2 ),
    worldWidth: width,
  } ) ).catch( error => {
    tables = null;
    throw error;
  } );
  return tables;
};

// The pixels of a species' predicted range, or null if there isn't one, e.g. for
// sea life and species with few records when the model was trained. The file is
// in the iOS app only, like the other models this fork adds.
export const fetchRangePixels = async ( taxonId: number ): Promise<RangePixels | null> => {
  if ( Platform.OS !== "ios" ) return null;
  const fileHeader = await readHeader( );
  const {
    count, indexAt, north, width: worldWidth,
  } = fileHeader;
  const row = await findTaxonRow( {
    path: RANGES_PATH, position: indexAt, rowBytes: ROW_BYTES, count,
  }, taxonId );
  if ( !row ) return null;
  const { bytes, at } = row;
  const [left, top, width, height] = [12, 14, 16, 18].map( field => bytes.u16le( at + field ) );
  const box = {
    left, top, width, height,
  };
  const [packed, rangeTables] = await Promise.all( [
    readBytes( bytes.u32le( at + 8 ), bytes.u32le( at + 4 ) ),
    readTables( fileHeader ),
  ] );
  const lines = unpackRange( toUint8Array( packed ), box, rangeTables );
  return {
    lines, box, worldWidth, north,
  };
};

// Whether any place is in both ranges
export const rangesOverlap = ( a: RangePixels, b: RangePixels ): boolean => {
  const left = Math.max( a.box.left, b.box.left );
  const right = Math.min( a.box.left + a.box.width, b.box.left + b.box.width );
  const top = Math.max( a.box.top, b.box.top );
  const bottom = Math.min( a.box.top + a.box.height, b.box.top + b.box.height );
  const isIn = ( { lines, box }: RangePixels, worldX: number, worldY: number ) => {
    const x = worldX - box.left;
    const stride = 1 + Math.ceil( box.width / 8 );
    const byte = lines[( worldY - box.top ) * stride + 1 + Math.floor( x / 8 )];
    // eslint-disable-next-line no-bitwise
    return ( ( byte >> ( 7 - ( x % 8 ) ) ) & 1 ) === 1;
  };
  for ( let y = top; y < bottom; y += 1 ) {
    for ( let x = left; x < right; x += 1 ) {
      if ( isIn( a, x, y ) && isIn( b, x, y ) ) return true;
    }
  }
  return false;
};

// The predicted range of a species to show on a map, or null if there isn't one
const fetchSpeciesRange = async (
  taxonId: number,
  color: number[] = RANGE_COLOR,
): Promise<SpeciesRange | null> => {
  const pixels = await fetchRangePixels( taxonId );
  if ( !pixels ) return null;
  const {
    lines, box, worldWidth, north,
  } = pixels;
  const {
    left, top, width, height,
  } = box;
  const longitudeAt = ( x: number ) => ( x / worldWidth ) * 360 - 180;
  const latitudeOfRow = ( y: number ) => latitudeAt(
    mercatorY( north ) - ( y / worldWidth ) * 2 * Math.PI,
  );
  return {
    uri: `data:image/png;base64,${toBase64( pngFromScanlines( lines, box, color ) )}`,
    bounds: [
      [latitudeOfRow( top ), longitudeAt( left + width )],
      [latitudeOfRow( top + height ), longitudeAt( left )],
    ],
    color,
    pixels,
  };
};

export default fetchSpeciesRange;
