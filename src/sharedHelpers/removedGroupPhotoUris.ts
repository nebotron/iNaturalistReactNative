import { AppState } from "react-native";
import { zustandStorage } from "stores/useStore";

const STORAGE_KEY = "removedGroupPhotoUris";
// Removals arriving together (a bulk delete, one tap per photo in the
// cropper) are saved once
const SAVE_DELAY_MS = 1000;

const load = ( ): string[] => {
  const raw = zustandStorage.getItem( STORAGE_KEY );
  if ( typeof raw !== "string" ) {
    return [];
  }
  try {
    const parsed = JSON.parse( raw );
    return Array.isArray( parsed )
      ? parsed.filter( ( uri ): uri is string => typeof uri === "string" )
      : [];
  } catch {
    return [];
  }
};

// The list is read once and kept here. It holds tens of thousands of URIs
// (1.2M chars, Nov 28-30) and only ever grows, and parsing, copying and
// rewriting all of it on every removal was the top named JS function in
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
  if ( cache ) zustandStorage.setItem( STORAGE_KEY, JSON.stringify( [...cache] ) );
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

export const addRemovedGroupPhotoUris = ( uris: string[] ): void => {
  if ( uris.length === 0 ) {
    return;
  }
  const set = removed( );
  const before = set.size;
  uris.forEach( uri => set.add( uri ) );
  if ( set.size !== before ) {
    cachedList = null;
    saveTimer ??= setTimeout( flush, SAVE_DELAY_MS );
  }
  listeners.forEach( listener => listener( uris ) );
};
