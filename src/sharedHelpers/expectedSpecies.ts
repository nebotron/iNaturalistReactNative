import { MainBundlePath, read } from "@dr.pogodin/react-native-fs";
import { Platform } from "react-native";
import { Bytes } from "sharedHelpers/cr3Metadata";

// How many more species a few visits would add at a place with few records,
// predicted by scripts/species_range. The file holds a short list of numbers
// per 0.25° of land and a matching list of weights per taxon, whose products
// add up to the count. The layout is described in
// scripts/species_range/export_counts.py.
const COUNTS_PATH = `${MainBundlePath}/species_counts.bin`;
const HEADER_BYTES = 24;

interface Counts {
  rank: number;
  rows: number;
  columns: number;
  north: number;
  weights: Map<number, Float32Array>;
  // Cells stored before each row, and which of the row's cells are stored
  rowStart: number[];
  stored: Bytes;
  cellsPosition: number;
}

const readBytes = async ( length: number, position: number ) => new Bytes(
  await read( COUNTS_PATH, length, position, "ascii" ),
);

const loadCounts = async ( ): Promise<Counts> => {
  const header = await readBytes( HEADER_BYTES, 0 );
  if ( header.text( 0, 4 ) !== "SCNT" ) throw new Error( "Not a species count file" );
  const [taxa, rank, rows, columns, north] = [4, 8, 12, 16, 20].map( at => header.u32le( at ) );
  const taxonBytes = 4 * ( 1 + rank );
  const rowsPosition = taxa * taxonBytes;
  const storedPosition = rowsPosition + rows * 4;
  const storedBytes = ( rows * columns ) / 8;
  const [tables, stored] = await Promise.all( [
    readBytes( storedPosition, HEADER_BYTES ),
    readBytes( storedBytes, HEADER_BYTES + storedPosition ),
  ] );

  const floatView = new DataView( new ArrayBuffer( 4 ) );
  const f32le = ( at: number ) => {
    floatView.setUint32( 0, tables.u32le( at ) );
    return floatView.getFloat32( 0 );
  };
  const weights = new Map<number, Float32Array>( );
  for ( let at = 0; at < rowsPosition; at += taxonBytes ) {
    const position = at;
    weights.set(
      tables.u32le( position ),
      Float32Array.from( { length: rank }, ( _, i ) => f32le( position + 4 * ( i + 1 ) ) ),
    );
  }
  return {
    rank,
    rows,
    columns,
    north: north / 100,
    weights,
    rowStart: Array.from( { length: rows }, ( _, row ) => tables.u32le( rowsPosition + row * 4 ) ),
    stored,
    cellsPosition: HEADER_BYTES + storedPosition + storedBytes,
  };
};

let counts: Promise<Counts> | null = null;
const getCounts = ( ) => {
  counts ||= loadCounts( ).catch( error => {
    counts = null;
    throw error;
  } );
  return counts;
};

const bitCount = ( byte: number, bits: number ) => {
  let n = 0;
  // eslint-disable-next-line no-bitwise
  for ( let bit = 0; bit < bits; bit += 1 ) n += ( byte >> bit ) & 1;
  return n;
};

// Where a point's cell is among those stored, or -1 at sea
const cellIndex = (
  {
    rows, columns, north, rowStart, stored,
  }: Counts,
  latitude: number,
  longitude: number,
) => {
  const degrees = 360 / columns;
  const row = Math.floor( ( north - latitude ) / degrees );
  const column = Math.floor( ( longitude + 180 ) / degrees ) % columns;
  if ( row < 0 || row >= rows ) return -1;
  const rowByte = row * ( columns / 8 );
  const byte = Math.floor( column / 8 );
  const bit = column % 8;
  // eslint-disable-next-line no-bitwise
  if ( !( ( stored.u8( rowByte + byte ) >> bit ) & 1 ) ) return -1;
  let index = rowStart[row] + bitCount( stored.u8( rowByte + byte ), bit );
  for ( let i = 0; i < byte; i += 1 ) index += bitCount( stored.u8( rowByte + i ), 8 );
  return index;
};

export const EXPECTED_SPECIES_AVAILABLE = Platform.OS === "ios";

// The expected count at each point, of species in any of these taxa, or of all
// species if none are given. Null if the file has no count for one of the
// taxa: it holds those with 150 species or more. The file is in the iOS app
// only, like the other models this fork adds.
const fetchExpectedSpecies = async (
  points: { latitude: number; longitude: number }[],
  taxonIds: number[] = [],
): Promise<number[] | null> => {
  if ( !EXPECTED_SPECIES_AVAILABLE ) return null;
  const loaded = await getCounts( );
  const { rank, weights, cellsPosition } = loaded;
  const wanted = ( taxonIds.length > 0
    ? taxonIds
    : [0] ).map( id => weights.get( id ) );
  if ( wanted.some( w => !w ) ) return null;
  const summed = Array.from(
    { length: rank },
    ( _, i ) => wanted.reduce( ( sum, w ) => sum + ( w?.[i] ?? 0 ), 0 ),
  );
  // Neighbors share a cell, so each is read once
  const byCell = new Map<number, Promise<number>>( );
  const countIn = async ( cell: number ) => {
    const bytes = await readBytes( rank, cellsPosition + cell * rank );
    const total = summed.reduce( ( sum, weight, i ) => {
      const value = bytes.u8( i );
      return sum + weight * ( value > 127
        ? value - 256
        : value );
    }, 0 );
    return Math.max( 0, total );
  };
  return Promise.all( points.map( ( { latitude, longitude } ) => {
    const cell = cellIndex( loaded, latitude, longitude );
    if ( cell < 0 ) return 0;
    const known = byCell.get( cell ) ?? countIn( cell );
    byCell.set( cell, known );
    return known;
  } ) );
};

export default fetchExpectedSpecies;
