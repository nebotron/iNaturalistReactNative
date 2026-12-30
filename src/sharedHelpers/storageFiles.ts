import { readDir } from "@dr.pogodin/react-native-fs";
import { remoteImageCachePath } from "appConstants/paths";
import { NativeModules } from "react-native";
import type { StorageCategory, StorageEntry } from "sharedHelpers/storageBreakdown";
import { getStorageEntries } from "sharedHelpers/storageBreakdown";

export type StorageFileKind = "image" | "sound" | "other";

export interface StorageFile {
  bytes: number;
  // Dates are in milliseconds, null where the platform doesn't report them
  createdAt: number | null;
  kind: StorageFileKind;
  lastUsedAt: number | null;
  modifiedAt: number | null;
  name: string;
  path: string;
}

export type StorageFileSort = "largest" | "recent" | "oldest";

const IMAGE_EXTENSION = /\.(jpe?g|png|gif|webp|heic|heif|hif|avif|tiff?|bmp|dng|cr2|cr3|nef|arw|raf)$/i;
const SOUND_EXTENSION = /\.(m4a|mp3|wav|aac|caf|ogg|flac|amr|3gp)$/i;

const isCachedRemoteImage = ( path: string ) => path.startsWith( `${remoteImageCachePath}/` );

export const storageFileKind = ( path: string ): StorageFileKind => {
  const name = path.slice( path.lastIndexOf( "/" ) + 1 );
  if ( IMAGE_EXTENSION.test( name ) ) return "image";
  if ( SOUND_EXTENSION.test( name ) ) return "sound";
  // The image cache names each image by a hash of its URL, with no extension.
  // Its own bookkeeping is in dot files, and an .alias file only names the image
  // that also serves another URL (DataCache.storeAlias in our faster-image patch).
  return isCachedRemoteImage( path ) && !name.startsWith( "." ) && !name.endsWith( ".alias" )
    ? "image"
    : "other";
};

const storageFile = (
  path: string,
  bytes: number,
  createdAt: number | null,
  modifiedAt: number | null,
  accessedAt: number | null,
): StorageFile => {
  let lastUsedAt = accessedAt === null
    ? null
    : Math.max( accessedAt, modifiedAt ?? 0 );
  // The image cache sets the modification date each time it reads an image.
  // The access date also moves when this screen shows the file.
  if ( isCachedRemoteImage( path ) ) lastUsedAt = modifiedAt;
  return {
    bytes,
    createdAt,
    kind: storageFileKind( path ),
    lastUsedAt,
    modifiedAt,
    name: path.slice( path.lastIndexOf( "/" ) + 1 ),
    path,
  };
};

// iOS lists a whole tree in one call, with dates react-native-fs doesn't
// report (StorageFiles.h). Android has no StorageFiles module.
interface StorageFilesModule {
  listFiles: ( root: string ) => Promise<{
    accessed: number[];
    created: number[];
    modified: number[];
    paths: string[];
    sizes: number[];
  }>;
}

const listNatively = async (
  module: StorageFilesModule,
  root: string,
): Promise<StorageFile[]> => {
  const {
    accessed, created, modified, paths, sizes,
  } = await module.listFiles( root );
  const base = root.replace( /\/+$/, "" );
  return paths.map( ( path, index ) => storageFile(
    path
      ? `${base}/${path}`
      : base,
    sizes[index],
    created[index],
    modified[index],
    accessed[index],
  ) );
};

const listDirectory = async ( root: string ): Promise<StorageFile[]> => {
  const entries = await readDir( root ).catch( ( ) => [] );
  const files = await Promise.all( entries.map( entry => ( entry.isDirectory( )
    ? listDirectory( entry.path )
    : [storageFile(
      entry.path,
      Number( entry.size ) || 0,
      null,
      entry.mtime?.getTime( ) ?? null,
      null,
    )] ) ) );
  return files.flat( );
};

const listEntry = async ( { isDirectory, path, size }: StorageEntry ): Promise<StorageFile[]> => {
  const { StorageFiles } = NativeModules as { StorageFiles?: StorageFilesModule };
  if ( StorageFiles ) return listNatively( StorageFiles, path );
  return isDirectory
    ? listDirectory( path )
    : [storageFile( path, size, null, null, null )];
};

// Every file counted in one category of the storage breakdown
export const getStorageFiles = async ( category: StorageCategory ): Promise<StorageFile[]> => {
  const entries = await getStorageEntries( );
  const files = await Promise.all( entries
    .filter( entry => entry.category === category )
    .map( listEntry ) );
  return files.flat( );
};

const lastDate = ( file: StorageFile ) => file.lastUsedAt ?? file.modifiedAt ?? 0;

export const sortStorageFiles = ( files: StorageFile[], sort: StorageFileSort ): StorageFile[] => {
  const compare = {
    largest: ( a: StorageFile, b: StorageFile ) => b.bytes - a.bytes,
    recent: ( a: StorageFile, b: StorageFile ) => lastDate( b ) - lastDate( a ),
    oldest: ( a: StorageFile, b: StorageFile ) => lastDate( a ) - lastDate( b ),
  }[sort];
  return [...files].sort( compare );
};

const KB = 1024;

export const formatFileSize = ( bytes: number ): string => {
  if ( bytes < KB ) return `${bytes} B`;
  // Compared after rounding, so nothing reads as 1024 KB
  if ( Math.round( bytes / KB ) < KB ) return `${Math.round( bytes / KB )} KB`;
  const megabytes = bytes / KB ** 2;
  if ( megabytes < 1023.95 ) return `${megabytes.toFixed( 1 )} MB`;
  return `${( bytes / KB ** 3 ).toFixed( 2 )} GB`;
};

// A file's path as a URL, for names with spaces or other reserved characters
export const storageFileUri = ( { path }: StorageFile ): string => (
  `file://${encodeURI( path ).replace( /#/g, "%23" ).replace( /\?/g, "%3F" )}`
);
