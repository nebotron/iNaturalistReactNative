import { clearGalleryResume } from "components/PhotoImporter/helpers/galleryResume";
import { AppState, NativeModules, Platform } from "react-native";
import { log } from "sharedHelpers/logger";
import { zustandStorage } from "stores/useStore";

const logger = log.extend( "removedGroupPhotoUris" );

const STORAGE_KEY = "removedGroupPhotoUris";
// Removals arriving together (a bulk delete, one tap per photo in the
// cropper) are saved once
const SAVE_DELAY_MS = 1000;

// The list is backed up to iCloud, which allows 1 MB for everything, so a
// Photos URI (ph://<UUID>/L0/001, 48 chars) is stored as its UUID's 16 bytes in
// URL-safe base64 (22 chars). Only an uppercase UUID is packed, so unpacking
// gives back exactly the URI that was packed; anything else is stored as is,
// which also reads lists saved as plain URIs.
const PH_URI = /^ph:\/\/([0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12})\/L0\/001$/;
const PACKED = /^[A-Za-z0-9_-]{22}$/;
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export const packUri = ( uri: string ): string => {
  const match = PH_URI.exec( uri );
  if ( !match ) return uri;
  // 32 hex digits are 128 bits; 22 base64 digits hold 132, the last 4 zero
  const bits = `${match[1].replace( /-/g, "" ).split( "" )
    .map( digit => parseInt( digit, 16 ).toString( 2 ).padStart( 4, "0" ) )
    .join( "" )}0000`;
  let packed = "";
  for ( let i = 0; i < 132; i += 6 ) packed += B64[parseInt( bits.slice( i, i + 6 ), 2 )];
  return packed;
};

export const unpackUri = ( stored: string ): string => {
  if ( !PACKED.test( stored ) ) return stored;
  const bits = stored.split( "" )
    .map( digit => B64.indexOf( digit ).toString( 2 ).padStart( 6, "0" ) )
    .join( "" );
  let hex = "";
  for ( let i = 0; i < 128; i += 4 ) {
    hex += parseInt( bits.slice( i, i + 4 ), 2 ).toString( 16 ).toUpperCase( );
  }
  return `ph://${hex.slice( 0, 8 )}-${hex.slice( 8, 12 )}-${hex.slice( 12, 16 )}-`
    + `${hex.slice( 16, 20 )}-${hex.slice( 20 )}/L0/001`;
};

const load = ( ): string[] => {
  const raw = zustandStorage.getItem( STORAGE_KEY );
  if ( typeof raw !== "string" ) {
    return [];
  }
  try {
    const parsed = JSON.parse( raw );
    return Array.isArray( parsed )
      ? parsed.filter( ( uri ): uri is string => typeof uri === "string" ).map( unpackUri )
      : [];
  } catch {
    return [];
  }
};

// The list is read once and kept here. It held tens of thousands of URIs
// (1.2M chars, Nov 28-30) before pruneRemovedGroupPhotoUris, and parsing,
// copying and rewriting all of it on every removal was the top named JS function in
// Group Photos and crop profiles, half of one burst, with young-generation
// GC on top of it.
let cache: Set<string> | null = null;
let cachedList: string[] | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const removed = ( ): Set<string> => {
  cache ??= new Set( load( ) );
  return cache;
};

const flush = ( ) => {
  if ( saveTimer ) {
    clearTimeout( saveTimer );
    saveTimer = null;
  }
  if ( cache ) zustandStorage.setItem( STORAGE_KEY, JSON.stringify( [...cache].map( packUri ) ) );
};

// Backgrounding may be the last chance to save before the process is killed
AppState.addEventListener( "change", state => {
  if ( state === "background" && saveTimer ) flush( );
} );

// For code that writes the stored list directly (the iCloud restore, tests):
// drops anything not yet saved and reads the stored list again on next use.
export const reloadRemovedGroupPhotoUris = ( ): void => {
  if ( saveTimer ) {
    clearTimeout( saveTimer );
    saveTimer = null;
  }
  cache = null;
  cachedList = null;
};

// Device photo URIs (ph:// on iOS) the user removed from the Group Photos
// import screen. An import doesn't delete them from the library — that would
// mean a PHPhotoLibrary confirmation per import, which iOS 26 can silently
// wedge (see promptDeleteOriginalDevicePhotos.ts). Instead they're recorded
// here at the moment of removal and treated as "gone": hidden from the photo
// picker (PhotoGallery.tsx), and filed in the imported album
// (queuedDeletionAlbum.ts, which listens here). The array is shared between
// callers until the next removal, so don't modify it.
export const getRemovedGroupPhotoUris = ( ): readonly string[] => {
  cachedList ??= [...removed( )];
  return cachedList;
};

type Listener = ( uris: string[] ) => void;
const listeners = new Set<Listener>( );

export const onRemovedGroupPhotoUris = ( listener: Listener ): ( ) => void => {
  listeners.add( listener );
  return ( ) => { listeners.delete( listener ); };
};

// Returns the URIs that weren't on the list already, which are what undoing
// the removal takes back off it.
export const addRemovedGroupPhotoUris = ( uris: string[] ): string[] => {
  if ( uris.length === 0 ) {
    return [];
  }
  const set = removed( );
  const added = [...new Set( uris )].filter( uri => !set.has( uri ) );
  added.forEach( uri => set.add( uri ) );
  if ( added.length > 0 ) {
    cachedList = null;
    saveTimer ??= setTimeout( flush, SAVE_DELAY_MS );
  }
  listeners.forEach( listener => listener( uris ) );
  return added;
};

// Undoes a removal in Group Photos: the photos are back in the import, so
// they're no longer "gone".
export const restoreRemovedGroupPhotoUris = ( uris: string[] ): void => {
  const set = removed( );
  const restored = uris.filter( uri => set.delete( uri ) );
  if ( restored.length === 0 ) return;
  // Shown in the photo picker again, maybe above where it resumes
  clearGalleryResume( );
  cachedList = null;
  saveTimer ??= setTimeout( flush, SAVE_DELAY_MS );
};

// Drops photos no longer in the library. Nothing else ever takes one off, so
// the list kept every photo ever removed (about 24,000 by Nov 30, 1.2M chars,
// too big for the iCloud backup) long after the imported album's deletion
// pass had deleted them. A deleted photo is already out of the picker and the
// album. Skipped without full Photos access, where existingAssets can't tell
// a deleted photo from one the user didn't share.
export const pruneRemovedGroupPhotoUris = async ( ): Promise<void> => {
  const { ImageCropper } = NativeModules as {
    ImageCropper?: { existingAssets?: ( phUris: string[] ) => Promise<string[]> };
  };
  if ( Platform.OS !== "ios" || !ImageCropper?.existingAssets ) return;
  const candidates = [...removed( )].filter( uri => uri.startsWith( "ph://" ) );
  if ( candidates.length === 0 ) return;
  let existing: Set<string>;
  try {
    existing = new Set( await ImageCropper.existingAssets( candidates ) );
  } catch ( error ) {
    logger.info( "removed_group_photos_prune_skipped", error );
    return;
  }
  // The cache read again: a removal or an iCloud restore may have come in
  // while Photos was being asked, and only what was asked about is dropped.
  const set = removed( );
  const gone = candidates.filter( uri => !existing.has( uri ) && set.delete( uri ) );
  if ( gone.length === 0 ) return;
  cachedList = null;
  flush( );
  logger.info( `removed_group_photos_pruned gone=${gone.length} kept=${set.size}` );
};
