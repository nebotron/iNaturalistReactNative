import {
  exists, readDir, stat,
} from "@dr.pogodin/react-native-fs";
import { unlink } from "sharedHelpers/util";

// 60s is enough to cover any Realm write race; filesToKeep already protects unsynced photos
const TRASHABLE_VINTAGE_MS = 60 * 1000;

const MAX_FOLDER_SIZE = 5 * 1024 * 1024 * 1024;
const TOO_NEW_THRESHOLD = 24 * 60 * 60 * 1000; // Files modified in the last 1 day (in milliseconds)

interface FileDetails {
  name: string;
  path: string;
  size: number;
  modifiedTime: number;
}

const removeSyncedFilesFromDirectory = async (
  directoryPath: string,
  // Names, or what returns them once the folder has been listed
  filesToKeep: string[] | ( ( listed: string[] ) => string[] ) = [],
) => {
  const directoryExists = await exists( directoryPath );
  if ( !directoryExists ) {
    return null;
  }

  // Membership is asked once per file in the directory, so an array turned the
  // two checks below into files × filesToKeep. Both are one entry per photo on
  // a device with a large library.
  const files = await readDir( directoryPath );
  const keepSet = new Set( typeof filesToKeep === "function"
    ? filesToKeep( files.map( ( { name } ) => name ) )
    : filesToKeep );
  let totalSize = 0;
  const fileDetails: FileDetails[] = [];
  const deletionPromises = Promise.all(
    files.map( async file => {
      let skipFile = false;

      if ( file.mtime ) {
        const age = Date.now() - file.mtime.getTime();
        // If this is too fresh to delete, skip. Maybe the file got writte
        // before the observation was written to realm and we're going to need
        // it in a few seconds
        if ( age < TRASHABLE_VINTAGE_MS ) {
          skipFile = true;
        }
      }
      const { name, path } = file;

      if ( keepSet.has( name ) ) {
        skipFile = true;
      }

      if ( skipFile ) {
        const fileStat = await stat( file.path );
        totalSize += fileStat.size;
        fileDetails.push( {
          name,
          path: file.path,
          size: fileStat.size,
          modifiedTime: fileStat.mtime,
        } );

        return;
      }

      console.log( `Deleting old file: ${path}` );
      await unlink( path );
    } ),
  );

  if ( totalSize <= MAX_FOLDER_SIZE ) {
    return deletionPromises;
  }

  // Folder size is still too big - delete the oldest biggest files first

  console.log( `Folder size exceeds limit. Current size: ${totalSize} bytes` );

  // Filter out files that are to be kept (e.g. unsynced files)
  let deletableFiles = fileDetails.filter( file => !keepSet.has( file.name ) );

  // Filter out files that are too new
  const now = Date.now();
  deletableFiles = deletableFiles.filter(
    file => now - new Date( file.modifiedTime ).getTime() >= TOO_NEW_THRESHOLD,
  );

  // Sort files by size (descending) and modified time (ascending)
  deletableFiles.sort( ( a, b ) => b.size - a.size || a.modifiedTime - b.modifiedTime );

  // Keep deleting files until we're below the max folder threshold
  let reducedSize = totalSize;

  const filesToDelete:string[] = [];

  deletableFiles.forEach( file => {
    if ( reducedSize <= MAX_FOLDER_SIZE ) return;

    console.log( `Deleted: ${file.path} (${file.size} bytes)` );
    reducedSize -= file.size;
    filesToDelete.push( file.path );
  } );

  if ( reducedSize > MAX_FOLDER_SIZE ) {
    console.warn( "Unable to reduce folder size below threshold with current rules." );
  } else {
    console.log( `Folder size is now under limit: ${reducedSize} bytes` );
  }

  return Promise.all(
    [deletionPromises, ...filesToDelete.map( async path => unlink( path ) )],
  );
};

export default removeSyncedFilesFromDirectory;
