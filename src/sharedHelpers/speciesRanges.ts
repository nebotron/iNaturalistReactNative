import { MainBundlePath, read } from "@dr.pogodin/react-native-fs";
import { Platform } from "react-native";
import { Bytes } from "sharedHelpers/cr3Metadata";

// Where each species may occur, predicted by scripts/species_range. The file
// holds a ready-made Web Mercator image per species, so the app only looks up
// where the image is and hands it to the map. Only the parts needed are read.
// The layout is described in scripts/species_range/export_app.py.
const RANGES_PATH = `${MainBundlePath}/species_ranges.bin`;
const HEADER_BYTES = 20;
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

let header: Promise<{ count: number; width: number; north: number }> | null = null;
const readHeader = ( ) => {
  header ||= readBytes( HEADER_BYTES, 0 ).then( bytes => {
    if ( bytes.text( 0, 4 ) !== "SRNG" ) throw new Error( "Not a species range file" );
    return {
      count: bytes.u32le( 4 ),
      width: bytes.u32le( 8 ),
      north: bytes.u32le( 16 ) / 100,
    };
  } ).catch( error => {
    header = null;
    throw error;
  } );
  return header;
};

// The predicted range of a species, or null if there isn't one, e.g. for sea
// life and species with few records when the model was trained. The file is in
// the iOS app only, like the other models this fork adds.
const fetchSpeciesRange = async ( taxonId: number ): Promise<SpeciesRange | null> => {
  if ( Platform.OS !== "ios" ) return null;
  const { count, width: worldWidth, north } = await readHeader( );
  let first = 0;
  let last = count;
  while ( last - first > BLOCK_ROWS ) {
    const middle = Math.floor( ( first + last ) / 2 );
    // eslint-disable-next-line no-await-in-loop
    const id = ( await readBytes( 4, HEADER_BYTES + middle * ROW_BYTES ) ).u32le( 0 );
    if ( id <= taxonId ) first = middle;
    else last = middle;
  }
  const rows = await readBytes( ( last - first ) * ROW_BYTES, HEADER_BYTES + first * ROW_BYTES );
  for ( let row = 0; row < rows.length; row += ROW_BYTES ) {
    if ( rows.u32le( row ) === taxonId ) {
      const left = rows.u16le( row + 12 );
      const top = rows.u16le( row + 14 );
      const width = rows.u16le( row + 16 );
      const height = rows.u16le( row + 18 );
      // eslint-disable-next-line no-await-in-loop
      const png = await read( RANGES_PATH, rows.u32le( row + 8 ), rows.u32le( row + 4 ), "base64" );
      const longitudeAt = ( x: number ) => ( x / worldWidth ) * 360 - 180;
      const latitudeOfRow = ( y: number ) => latitudeAt(
        mercatorY( north ) - ( y / worldWidth ) * 2 * Math.PI,
      );
      return {
        uri: `data:image/png;base64,${png}`,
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
