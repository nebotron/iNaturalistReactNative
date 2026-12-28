import { DocumentDirectoryPath, readDir } from "@dr.pogodin/react-native-fs";
import { remoteImageCachePath } from "appConstants/paths";
import { clipKind } from "components/AudioId/audioIdHistory";
import { NativeModules } from "react-native";
import { listMmkvFiles } from "sharedHelpers/trimMmkvFiles";

const MB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

type Tally = Record<string, { n: number; mb: number }>;

const tally = async (
  dir: string,
  groupOf: ( file: { name: string; mtime?: Date | null } ) => string,
): Promise<string> => {
  const files = ( await readDir( dir ).catch( ( ) => [] ) ).filter( file => file.isFile( ) );
  const groups: Tally = {};
  files.forEach( file => {
    const group = groupOf( file );
    groups[group] = groups[group] ?? { n: 0, mb: 0 };
    groups[group].n += 1;
    groups[group].mb += ( Number( file.size ) || 0 ) / MB;
  } );
  return JSON.stringify( Object.fromEntries( Object.entries( groups )
    .map( ( [group, { n, mb }] ) => [group, { n, mb: Math.round( mb ) }] ) ) );
};

const viewedAge = ( mtime?: Date | null ) => {
  const days = ( Date.now( ) - new Date( mtime ?? 0 ).getTime( ) ) / DAY_MS;
  // The groups FasterImageCacheReads (our faster-image patch) uses too
  const limit = [1, 2, 3, 5, 7, 14, 30].find( d => days < d );
  return limit
    ? `under${limit}d`
    : "older";
};

// Group → [reads, KB]
const getCacheReads = async ( ): Promise<Record<string, [number, number]>> => (
  await NativeModules.FasterImageViewManager?.cacheReadsByAge?.( ).catch( ( ) => null ) ?? {}
);

// What fills the folders storage_metrics gives only a total for, as JSON
// strings since the log's extra takes only primitives:
// - imageCacheByAge: remote images by when they were last shown (our
//   faster-image patch touches a file's date when it's read), to tell how much
//   of the cache is worth keeping, and the playback copies of sounds with them
// - imageCacheReads: reads of those images by how long they had gone unread
//   until then, over every launch: what a smaller limit would download again
// - audioClipsByKind: 332 MB stayed there though detected clips expire after
//   three days (Dec 24-26)
// - largestMmkvFilesKB: the MMKV files on disk
const getCacheContents = async ( ) => {
  const [imageCacheByAge, imageCacheReads, audioClipsByKind, mmkvFiles] = await Promise.all( [
    tally( remoteImageCachePath, file => ( file.name.endsWith( ".caf" )
      ? "sounds"
      : viewedAge( file.mtime ) ) ),
    getCacheReads( ),
    tally( `${DocumentDirectoryPath}/audioIdClips`, file => clipKind( file.name ) ),
    listMmkvFiles( ),
  ] );
  return {
    imageCacheByAge,
    imageCacheReads: JSON.stringify( Object.fromEntries( Object.entries( imageCacheReads )
      .map( ( [group, [n, kb]] ) => [group, { n, mb: Math.round( kb / 1024 ) }] ) ) ),
    audioClipsByKind,
    largestMmkvFilesKB: JSON.stringify( Object.fromEntries( mmkvFiles.slice( 0, 8 )
      .map( ( { id, bytes } ) => [id, Math.round( bytes / 1024 )] ) ) ),
  };
};

export default getCacheContents;
