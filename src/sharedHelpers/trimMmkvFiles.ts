import { DocumentDirectoryPath, readDir } from "@dr.pogodin/react-native-fs";
import { MMKV } from "react-native-mmkv";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "trimMmkvFiles" );

const MB = 1024 * 1024;
// Smaller files have little to give back, so they aren't opened for it
const MIN_BYTES = MB;
// Instance id → its file's size after its last trim. Trimming rewrites the
// whole file even when it can't shrink, so one is trimmed again only once its
// size has changed.
const trimmedSizes = new MMKV( { id: "mmkv-trimmed-sizes" } );
// The app is left several times as often as it's launched, when this used to run
const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;
const TRIMMED_AT_KEY = "_trimmedAt";

export interface MmkvFile {
  id: string;
  bytes: number;
}

// The files behind the app's MMKV instances, largest first. Each is named for
// its instance's id, next to an <id>.crc.
export const listMmkvFiles = async ( ): Promise<MmkvFile[]> => (
  await readDir( `${DocumentDirectoryPath}/mmkv` ).catch( ( ) => [] )
).filter( file => file.isFile( ) && !file.name.endsWith( ".crc" ) )
  .map( file => ( { id: file.name, bytes: Number( file.size ) || 0 } ) )
  .sort( ( a, b ) => b.bytes - a.bytes );

const totalBytes = ( files: MmkvFile[] ) => files.reduce( ( sum, { bytes } ) => sum + bytes, 0 );

// MMKV files double as they fill and never shrink on their own: they took
// 92 MB on disk with 5 MB in use in the default one, the only one trimmed
// (storage_metrics, Dec 24-26). Gives back their empty space, at most every six
// hours.
const trimMmkvFiles = async ( ) => {
  const now = Date.now( );
  if ( now - ( trimmedSizes.getNumber( TRIMMED_AT_KEY ) ?? 0 ) < MIN_INTERVAL_MS ) return;
  trimmedSizes.set( TRIMMED_AT_KEY, now );
  const before = await listMmkvFiles( );
  const grown = before.filter( ( { id, bytes } ) => bytes >= MIN_BYTES
    && trimmedSizes.getNumber( id ) !== bytes );
  if ( grown.length === 0 ) return;
  grown.forEach( ( { id } ) => new MMKV( { id } ).trim( ) );
  const after = await listMmkvFiles( );
  const trimmedIds = new Set( grown.map( ( { id } ) => id ) );
  after.filter( ( { id } ) => trimmedIds.has( id ) )
    .forEach( ( { id, bytes } ) => trimmedSizes.set( id, bytes ) );
  logger.info( `mmkv_trim files=${grown.length} `
    + `fromMB=${Math.round( totalBytes( before ) / MB )} `
    + `toMB=${Math.round( totalBytes( after ) / MB )}` );
};

export default trimMmkvFiles;
