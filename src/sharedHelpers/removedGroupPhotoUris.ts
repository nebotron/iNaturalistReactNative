import { AppState } from "react-native";
import { zustandStorage } from "stores/useStore";

// The list as it stood before removals were saved in chunks. Never rewritten
// here, so iCloud backup keeps mirroring it as it is, and an iCloud restore
// writes it directly (see reloadRemovedGroupPhotoUris).
const STORAGE_KEY = "removedGroupPhotoUris";
// Removals since then, in numbered chunks of up to CHUNK_SIZE URIs. Saving
// rewrites only the last chunk: rewriting the whole list was 1.25 MB of JSON
// written to MMKV for every removal (Dec 1), and still showed up in the young
// generation GC of crop and Group Photos profiles after it stopped being
// re-read on every removal.
const CHUNK_COUNT_KEY = `${STORAGE_KEY}.chunks`;
const chunkKey = ( index: number ) => `${STORAGE_KEY}.chunk.${index}`;
const CHUNK_SIZE = 500;
// Removals arriving together (a bulk delete, one tap per photo in the
// cropper) are saved once
const SAVE_DELAY_MS = 1000;

const readList = ( key: string ): string[] => {
  const raw = zustandStorage.getItem( key );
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
// Removed but not yet saved, in the order they were removed
let unsaved: string[] = [];
let chunkCount = 0;
let lastChunk: string[] = [];

const removed = ( ): Set<string> => {
  if ( !cache ) {
    const set = new Set( readList( STORAGE_KEY ) );
    chunkCount = Number( zustandStorage.getItem( CHUNK_COUNT_KEY ) ) || 0;
    lastChunk = [];
    for ( let index = 0; index < chunkCount; index += 1 ) {
      lastChunk = readList( chunkKey( index ) );
      lastChunk.forEach( uri => set.add( uri ) );
    }
    cache = set;
  }
  return cache;
};

const flush = ( ) => {
  if ( saveTimer ) {
    clearTimeout( saveTimer );
    saveTimer = null;
  }
  if ( unsaved.length === 0 ) return;
  const pending = unsaved;
  unsaved = [];
  let offset = 0;
  while ( offset < pending.length ) {
    if ( chunkCount === 0 || lastChunk.length >= CHUNK_SIZE ) {
      chunkCount += 1;
      lastChunk = [];
    }
    const room = CHUNK_SIZE - lastChunk.length;
    lastChunk = [...lastChunk, ...pending.slice( offset, offset + room )];
    offset += room;
    zustandStorage.setItem( chunkKey( chunkCount - 1 ), JSON.stringify( lastChunk ) );
  }
  // After the chunks, so a chunk is only ever counted once it's written
  zustandStorage.setItem( CHUNK_COUNT_KEY, String( chunkCount ) );
};

// Backgrounding may be the last chance to save before the process is killed
AppState.addEventListener( "change", state => {
  if ( state === "background" && saveTimer ) flush( );
} );

// For code that writes the stored list directly (the iCloud restore, tests):
// drops anything not yet saved and reads the stored list again on next use.
// Chunks saved on this install are kept, so a restore adds to them.
export const reloadRemovedGroupPhotoUris = ( ): void => {
  if ( saveTimer ) {
    clearTimeout( saveTimer );
    saveTimer = null;
  }
  cache = null;
  cachedList = null;
  unsaved = [];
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
  uris.forEach( uri => {
    if ( set.has( uri ) ) return;
    set.add( uri );
    unsaved.push( uri );
  } );
  if ( set.size !== before ) {
    cachedList = null;
    saveTimer ??= setTimeout( flush, SAVE_DELAY_MS );
  }
  listeners.forEach( listener => listener( uris ) );
};
