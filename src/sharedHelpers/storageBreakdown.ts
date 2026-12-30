import {
  CachesDirectoryPath,
  DocumentDirectoryPath,
  LibraryDirectoryPath,
  MainBundlePath,
  readDir,
  TemporaryDirectoryPath,
} from "@dr.pogodin/react-native-fs";
import { Platform } from "react-native";
import Config from "react-native-config";
import { directoryBytes } from "sharedHelpers/storageMetrics";

export type StorageCategory =
  | "photos"
  | "sounds"
  | "videos"
  | "usbImports"
  | "audioId"
  | "database"
  | "appSettings"
  | "temporaryPhotos"
  | "aiModels"
  | "cache"
  | "app"
  | "other";

export interface StorageBreakdown {
  // Largest first, zero-byte categories left out
  categories: { category: StorageCategory; bytes: number }[];
  totalBytes: number;
}

// Top-level names in Documents, matched by prefix so a Realm's .lock, .note
// and .management siblings land with it
const DOCUMENT_PREFIXES: [string, StorageCategory][] = [
  ["photoUploads", "photos"],
  ["soundUploads", "sounds"],
  ["videoLibrary", "videos"],
  ["usbStaging", "usbImports"],
  ["audioIdClips", "audioId"],
  ["db.realm", "database"],
  ["mmkv", "appSettings"],
  ["rotatedOriginalPhotos", "temporaryPhotos"],
  ["galleryPhotos", "temporaryPhotos"],
  ["rollbackPhotos", "temporaryPhotos"],
  ["computerVisionSuggestions", "temporaryPhotos"],
  ["importCrops", "temporaryPhotos"],
  // Android copies its models out of the APK into Documents; iOS reads them
  // from the app bundle
  ...[
    Config.ANDROID_MODEL_FILE_NAME,
    Config.ANDROID_TAXONOMY_FILE_NAME,
    Config.ANDROID_GEOMODEL_FILE_NAME,
  ].filter( ( name ): name is string => !!name )
    .map( name => [name, "aiModels"] as [string, StorageCategory] ),
];

export const categoryForDocument = ( name: string ): StorageCategory => DOCUMENT_PREFIXES
  .find( ( [prefix] ) => name.startsWith( prefix ) )?.[1] ?? "other";

export interface StorageEntry {
  category: StorageCategory;
  isDirectory: boolean;
  path: string;
  size: number;
}

// The files and folders that hold everything the app keeps on the device. None
// is inside another, and each is in exactly one category.
export const getStorageEntries = async ( ): Promise<StorageEntry[]> => {
  const list = async (
    root: string,
    categoryFor: ( name: string ) => StorageCategory,
  ): Promise<StorageEntry[]> => (
    await readDir( root ).catch( ( ) => [] )
  ).map( entry => ( {
    category: categoryFor( entry.name ),
    isDirectory: entry.isDirectory( ),
    path: entry.path,
    size: Number( entry.size ) || 0,
  } ) );
  const directory = ( path: string, category: StorageCategory ): StorageEntry => ( {
    category, isDirectory: true, path, size: 0,
  } );

  // On Android the temporary directory is the cache directory
  const caches = [...new Set( [CachesDirectoryPath, TemporaryDirectoryPath] )]
    .filter( Boolean )
    .map( root => directory( root, "cache" ) );
  const documents = await list( DocumentDirectoryPath, categoryForDocument );
  if ( Platform.OS !== "ios" ) return [...documents, ...caches];

  // iOS Library holds Caches (counted above) plus preferences and the like
  const library = LibraryDirectoryPath
    ? ( await list( LibraryDirectoryPath, ( ) => "other" ) )
      .filter( ( { path } ) => path !== CachesDirectoryPath && !path.endsWith( "/Caches" ) )
    : [];
  const bundle = MainBundlePath
    ? [directory( MainBundlePath, "app" )]
    : [];
  return [...documents, ...caches, ...library, ...bundle];
};

// Every byte the app keeps on the device, by what it's for
const getStorageBreakdown = async ( ): Promise<StorageBreakdown> => {
  const bytes: Partial<Record<StorageCategory, number>> = {};
  const entries = await getStorageEntries( );
  await Promise.all( entries.map( async ( {
    category, isDirectory, path, size,
  } ) => {
    const entryBytes = isDirectory
      ? await directoryBytes( path )
      : size;
    bytes[category] = ( bytes[category] ?? 0 ) + entryBytes;
  } ) );

  const categories = ( Object.entries( bytes ) as [StorageCategory, number][] )
    .filter( ( [, size] ) => size > 0 )
    .map( ( [category, size] ) => ( { category, bytes: size } ) )
    .sort( ( a, b ) => b.bytes - a.bytes );
  return {
    categories,
    totalBytes: categories.reduce( ( sum, { bytes: size } ) => sum + size, 0 ),
  };
};

export default getStorageBreakdown;
