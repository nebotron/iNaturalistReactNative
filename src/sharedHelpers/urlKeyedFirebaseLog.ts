import { MMKV } from "react-native-mmkv";
import {
  countPendingFirebaseWrites,
  flushFirebaseWrites,
  queueFirebaseWrite,
} from "sharedHelpers/firebaseBatch";
import zustandMMKVBackingStorage from "stores/zustandMMKVBackingStorage";

// Firebase is the record; the device keeps an entry only long enough to show
// the user their own framing again when they come back to a photo.
const LOCAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// A local entry: the value, when it was saved, and whether Firebase has it
interface LocalEntry<T> { v: T; t: number; synced?: boolean }

// Normalise photo URLs to the "large" size so an entry saved against one size
// (e.g. the large URL the crop tool stores) is found when looked up under
// another (e.g. the original-size URL the explore page uses), and vice-versa.
const PHOTO_SIZES = ["square", "small", "medium", "large", "original"];
const photoUrlAtSize = ( url: string, size: string ): string => url.replace(
  /\/(square|small|medium|large|original)(\.(?:jpe?g|png|webp|gif))/i,
  `/${size}$2`,
);
const normalizePhotoUrl = ( url: string ): string => photoUrlAtSize( url, "large" );

// Firebase keys can't contain . $ # [ ] / — encodeURIComponent escapes all of
// those except the dot, which we handle explicitly.
const fbKey = ( url: string ): string => encodeURIComponent( url ).replace( /\./g, "%2E" );

interface UrlKeyedFirebaseLogOptions<T> {
  // MMKV key for the local log and the label used by the local-only logger.
  storageKey: string;
  // Child path under CROP_LOG_FIREBASE_URL the offline tuning scripts read.
  firebasePath: string;
  // Store entries under the "large"-normalized URL rather than the raw key.
  normalizeKeyOnSave?: boolean;
  // Whether an entry for this (already key-resolved) URL is worth syncing.
  shouldSync: ( url: string ) => boolean;
  // Flattened shape written to Firebase for a value keyed by url.
  toFirebaseEntry: ( url: string, value: T ) => Record<string, unknown>;
}

export interface UrlKeyedFirebaseLog<T> {
  // Oldest first
  list: ( ) => { url: string; value: T; savedAt: number }[];
  save: ( photoUrl: string, value: T ) => void;
  remove: ( photoUrl: string ) => void;
  get: ( url: string ) => T | null;
  subscribe: ( listener: ( ) => void ) => ( ) => void;
  // Saves and removals Firebase hasn't confirmed yet
  countUnsent: ( ) => number;
  // Retries entries Firebase never got, and drops synced ones past LOCAL_TTL_MS
  maintain: ( ) => Promise<void>;
}

// Factory for a URL-keyed log that mirrors write-only to a Firebase RTDB path
// for offline CV-tuning scripts. The app never reads Firebase — viewers show
// the local log instead, since the local copy is what the app itself acted on.
// Locally it's an MMKV instance of its own with one key per URL, so a save
// writes one entry and a lookup reads one, rather than the whole log.
export const createUrlKeyedFirebaseLog = <T>(
  options: UrlKeyedFirebaseLogOptions<T>,
): UrlKeyedFirebaseLog<T> => {
  const {
    storageKey, firebasePath, normalizeKeyOnSave = false, shouldSync, toFirebaseEntry,
  } = options;
  const listeners = new Set<( ) => void>( );
  const store = new MMKV( { id: storageKey } );

  const read = ( key: string ): LocalEntry<T> | null => {
    const json = store.getString( key );
    if ( !json ) return null;
    try {
      return JSON.parse( json ) as LocalEntry<T>;
    } catch {
      return null;
    }
  };
  const write = ( key: string, entry: LocalEntry<T> ) => store.set( key, JSON.stringify( entry ) );

  // Until the local log had its own instance it was one JSON blob in the
  // default one, rewritten in full on every save. It went up to Firebase as it
  // was saved, so count it as synced and let it age out from now.
  const legacy = zustandMMKVBackingStorage.getString( storageKey );
  if ( legacy ) {
    try {
      const now = Date.now( );
      Object.entries( JSON.parse( legacy ) as Record<string, T> )
        .forEach( ( [key, v] ) => write( key, { v, t: now, synced: true } ) );
    } catch {
      // Unreadable; nothing to keep
    }
    zustandMMKVBackingStorage.delete( storageKey );
  }

  // Oldest first
  const entries = ( ) => store.getAllKeys( )
    .map( key => [key, read( key )] as const )
    .filter( ( e ): e is readonly [string, LocalEntry<T>] => !!e[1] )
    .sort( ( a, b ) => a[1].t - b[1].t );

  const list = ( ) => entries( )
    .map( ( [url, entry] ) => ( { url, value: entry.v, savedAt: entry.t } ) );

  // Write a single entry to its own URL-keyed child. Keying by the photo URL
  // means re-saving a photo overwrites its entry instead of appending a
  // duplicate, and writing one child never downloads the (ever-growing) log to
  // merge — that read-before-write was the biggest source of Firebase download
  // traffic. Marks the entry synced once Firebase has it; one that fails is
  // retried by maintain( ) later (maintainFirebaseLogs).
  const putToFirebase = ( url: string, entry: LocalEntry<T> ) => {
    queueFirebaseWrite( firebasePath, fbKey( url ), toFirebaseEntry( url, entry.v ), {
      persist: false,
      onSent: ( ) => {
        // Only if it wasn't changed or removed meanwhile
        if ( read( url )?.t === entry.t ) write( url, { ...entry, synced: true } );
      },
    } );
  };

  // URL-keyed storage lets us delete the single child directly — no download.
  const deleteFromFirebase = ( url: string ) => {
    queueFirebaseWrite( firebasePath, fbKey( url ), null );
  };

  const save = ( photoUrl: string, value: T ) => {
    const key = normalizeKeyOnSave
      ? normalizePhotoUrl( photoUrl )
      : photoUrl;
    const entry = { v: value, t: Date.now( ) };
    write( key, entry );
    listeners.forEach( l => l( ) );
    // Only sync entries whose value was actually written to Firebase, so we
    // never issue a request for a key that was skipped on save.
    if ( !shouldSync( key ) ) return;
    putToFirebase( key, entry );
  };

  const remove = ( photoUrl: string ) => {
    // Entries from before keys were normalized are under other sizes, and would
    // stand in for the one removed
    const keys = normalizeKeyOnSave
      ? [...new Set( PHOTO_SIZES.map( size => photoUrlAtSize( photoUrl, size ) ) )]
      : [photoUrl];
    keys.forEach( key => store.delete( key ) );
    listeners.forEach( l => l( ) );
    keys.filter( shouldSync ).forEach( deleteFromFirebase );
  };

  const get = ( url: string ): T | null => (
    read( url ) ?? read( normalizePhotoUrl( url ) )
  )?.v ?? null;

  const maintain = async ( ) => {
    const cutoff = Date.now( ) - LOCAL_TTL_MS;
    entries( ).forEach( ( [key, entry] ) => {
      // Local paths never sync and are long gone by now
      if ( !shouldSync( key ) || entry.synced ) {
        if ( entry.t < cutoff ) store.delete( key );
      } else {
        putToFirebase( key, entry );
      }
    } );
    await flushFirebaseWrites( );
  };

  const subscribe = ( listener: ( ) => void ): ( ) => void => {
    listeners.add( listener );
    return ( ) => listeners.delete( listener );
  };

  const countUnsent = ( ) => entries( )
    .filter( ( [key, entry] ) => shouldSync( key ) && !entry.synced ).length
    + countPendingFirebaseWrites( firebasePath );

  return {
    list, save, remove, get, subscribe, countUnsent, maintain,
  };
};
