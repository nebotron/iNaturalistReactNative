import { read } from "@dr.pogodin/react-native-fs";
import { Bytes } from "sharedHelpers/cr3Metadata";

// Rows read at once when the search has narrowed this far
const BLOCK_ROWS = 64;

export const readFileBytes = async (
  path: string,
  length: number,
  position: number,
) => new Bytes( await read( path, length, position, "ascii" ) );

interface Table {
  path: string;
  position: number;
  rowBytes: number;
  count: number;
}

// Finds a taxon in a file's table of equal-sized rows, sorted by the taxon id
// each starts with, reading only a few of them. Null if it isn't there.
export const findTaxonRow = async (
  {
    path, position, rowBytes, count,
  }: Table,
  taxonId: number,
): Promise<{ bytes: Bytes; at: number } | null> => {
  let first = 0;
  let last = count;
  while ( last - first > BLOCK_ROWS ) {
    const middle = Math.floor( ( first + last ) / 2 );
    // eslint-disable-next-line no-await-in-loop
    const id = ( await readFileBytes( path, 4, position + middle * rowBytes ) ).u32le( 0 );
    if ( id <= taxonId ) first = middle;
    else last = middle;
  }
  const bytes = await readFileBytes(
    path,
    ( last - first ) * rowBytes,
    position + first * rowBytes,
  );
  for ( let at = 0; at < bytes.length; at += rowBytes ) {
    if ( bytes.u32le( at ) === taxonId ) return { bytes, at };
  }
  return null;
};
