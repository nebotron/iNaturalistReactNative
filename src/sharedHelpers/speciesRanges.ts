import { MainBundlePath, read } from "@dr.pogodin/react-native-fs";
import { Platform } from "react-native";
import { Bytes } from "sharedHelpers/cr3Metadata";
import type { RangeTables } from "sharedHelpers/speciesRangeImage";
import { CONTEXTS, pngFromScanlines, unpackRange } from "sharedHelpers/speciesRangeImage";

// Where each species may occur, predicted by scripts/species_range. The file
// holds a ready-made Web Mercator image per species, so the app only looks up
// where the image is, unpacks it and hands it to the map. Only the parts needed
// are read. The layout is described in scripts/species_range/pack_ranges.js.
const RANGES_PATH = `${MainBundlePath}/species_ranges.bin`;
const HEADER_BYTES = 24;
const ROW_BYTES = 20;
// Rows of the index read at once when the search has narrowed this far
const BLOCK_ROWS = 64;

export interface SpeciesRange {
  uri: string;
  // [north, east], [south, west], as react-native-maps' Overlay takes them
  bounds: [[number, number], [number, number]];
}

const readBytes = async ( length: number, position: number ) => new Bytes(
  await read( RANGES_PATH, length, position, "ascii" ),
);

const RAD = Math.PI / 180;
const mercatorY = ( latitude: number ) => Math.log(
  Math.tan( ( Math.PI / 4 ) + ( ( latitude * RAD ) / 2 ) ),
);
const latitudeAt = ( y: number ) => ( 2 * Math.atan( Math.exp( y ) ) - Math.PI / 2 ) / RAD;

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
  color: number[];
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
      color: [20, 21, 22, 23].map( at => bytes.u8( at ) ),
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

// The predicted range of a species, or null if there isn't one, e.g. for sea
// life and species with few records when the model was trained. The file is in
// the iOS app only, like the other models this fork adds.
const fetchSpeciesRange = async ( taxonId: number ): Promise<SpeciesRange | null> => {
  if ( Platform.OS !== "ios" ) return null;
  const fileHeader = await readHeader( );
  const {
    color, count, indexAt, north, width: worldWidth,
  } = fileHeader;
  let first = 0;
  let last = count;
  while ( last - first > BLOCK_ROWS ) {
    const middle = Math.floor( ( first + last ) / 2 );
    // eslint-disable-next-line no-await-in-loop
    const id = ( await readBytes( 4, indexAt + middle * ROW_BYTES ) ).u32le( 0 );
    if ( id <= taxonId ) first = middle;
    else last = middle;
  }
  const rows = await readBytes( ( last - first ) * ROW_BYTES, indexAt + first * ROW_BYTES );
  for ( let row = 0; row < rows.length; row += ROW_BYTES ) {
    if ( rows.u32le( row ) === taxonId ) {
      const left = rows.u16le( row + 12 );
      const top = rows.u16le( row + 14 );
      const width = rows.u16le( row + 16 );
      const height = rows.u16le( row + 18 );
      const box = {
        left, top, width, height,
      };
      // eslint-disable-next-line no-await-in-loop
      const [packed, rangeTables] = await Promise.all( [
        readBytes( rows.u32le( row + 8 ), rows.u32le( row + 4 ) ),
        readTables( fileHeader ),
      ] );
      const lines = unpackRange( toUint8Array( packed ), box, rangeTables );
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
      };
    }
  }
  return null;
};

export default fetchSpeciesRange;
