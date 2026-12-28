import { DocumentDirectoryPath, readDir } from "@dr.pogodin/react-native-fs";
import { remoteImageCachePath } from "appConstants/paths";
import { clipKind } from "components/AudioId/audioIdHistory";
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
  if ( days < 1 ) return "under1d";
  if ( days < 7 ) return "under7d";
  if ( days < 30 ) return "under30d";
  return "older";
};

// What fills the folders storage_metrics gives only a total for, as JSON
// strings since the log's extra takes only primitives:
// - imageCacheByAge: remote images by when they were last shown (our
//   faster-image patch touches a file's date when it's read), to tell how much
//   of the cache is worth keeping, and the playback copies of sounds with them
// - audioClipsByKind: 332 MB stayed there though detected clips expire after
//   three days (Dec 24-26)
// - largestMmkvFilesKB: the MMKV files on disk
const getCacheContents = async ( ) => {
  const [imageCacheByAge, audioClipsByKind, mmkvFiles] = await Promise.all( [
    tally( remoteImageCachePath, file => ( file.name.endsWith( ".caf" )
      ? "sounds"
      : viewedAge( file.mtime ) ) ),
    tally( `${DocumentDirectoryPath}/audioIdClips`, file => clipKind( file.name ) ),
    listMmkvFiles( ),
  ] );
  return {
    imageCacheByAge,
    audioClipsByKind,
    largestMmkvFilesKB: JSON.stringify( Object.fromEntries( mmkvFiles.slice( 0, 8 )
      .map( ( { id, bytes } ) => [id, Math.round( bytes / 1024 )] ) ) ),
  };
};

export default getCacheContents;
