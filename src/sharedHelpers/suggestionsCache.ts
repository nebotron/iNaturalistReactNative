import { MMKV } from "react-native-mmkv";
import compactSuggestions from "sharedHelpers/compactSuggestions";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "suggestionsCache" );

// Persists CV suggestion results (online and offline) to disk so they
// survive app restarts. Scoring a photo is expensive (network round-trip for
// the online model, on-device inference for the offline model), and results
// for a given photo + location never change, so there's no reason to redo
// that work just because the app was relaunched.
const CACHE_MMKV_ID = "cv-suggestions-cache";
const KEY_INDEX_KEY = "__keyIndex";
// Bound how many entries we keep on disk so the cache can't grow forever as
// a user accumulates photos over the life of the install.
const MAX_CACHE_ENTRIES = 300;
const COMPACTED_KEY = "__compacted";

const store = new MMKV( { id: CACHE_MMKV_ID } );

const getKeyIndex = ( ): string[] => {
  const raw = store.getString( KEY_INDEX_KEY );
  if ( !raw ) return [];
  try {
    return JSON.parse( raw );
  } catch {
    return [];
  }
};

export function getCachedSuggestions<T>( key: string ): T | undefined {
  const raw = store.getString( key );
  let result: T | undefined;
  if ( raw ) {
    try {
      result = JSON.parse( raw ) as T;
    } catch {
      result = undefined;
    }
  }
  return result;
}

export function setCachedSuggestions<T>( key: string, value: T ): void {
  store.set( key, JSON.stringify( value ) );

  // Move this key to the most-recently-used end of the index, evicting the
  // oldest entries once we're over the cap.
  const keys = getKeyIndex( ).filter( existingKey => existingKey !== key );
  keys.push( key );
  while ( keys.length > MAX_CACHE_ENTRIES ) {
    const oldestKey = keys.shift( );
    if ( oldestKey ) store.delete( oldestKey );
  }
  store.set( KEY_INDEX_KEY, JSON.stringify( keys ) );
}

export function clearSuggestionsCache( ): void {
  store.clearAll( );
}

// Shrinks the online results saved before compactSuggestions, once. Reads every
// entry, so it's for when the app goes to the background.
export function compactSuggestionsCache( ): void {
  if ( store.getBoolean( COMPACTED_KEY ) ) return;
  try {
    let entries = 0;
    let fromLength = 0;
    let toLength = 0;
    getKeyIndex( ).filter( key => !key.startsWith( "offline|" ) ).forEach( key => {
      const raw = store.getString( key );
      if ( !raw ) return;
      try {
        const compacted = JSON.stringify( compactSuggestions( JSON.parse( raw ) ) );
        store.set( key, compacted );
        entries += 1;
        fromLength += raw.length;
        toLength += compacted.length;
      } catch {
        // Left as it is: getCachedSuggestions ignores what it can't parse
      }
    } );
    store.delete( "__sweptAt" );
    store.set( COMPACTED_KEY, true );
    // trimMmkvFiles skips a file whose size hasn't changed, and shrinking its
    // entries doesn't change it
    store.trim( );
    logger.info( `cv_cache_compacted online=${entries} `
      + `fromKB=${Math.round( fromLength / 1024 )} toKB=${Math.round( toLength / 1024 )}` );
  } catch ( error ) {
    logger.error( "compactSuggestionsCache failed", error );
  }
}

// Cache-key builders shared by the online/offline suggestion hooks and the
// prefetch helper, so a photo scored ahead of time lands under the exact key
// the Suggestions screen later reads from (i.e. each photo is only ever
// processed once).
export const onlineSuggestionsCacheKey = (
  queryKey: unknown[],
  hasCurrentUser: boolean,
  locale: string,
): string => JSON.stringify( [...queryKey, "online", hasCurrentUser, locale] );

export const offlineSuggestionsCacheKey = (
  photoUri: string,
  latitude?: number,
  longitude?: number,
): string => `offline|${photoUri}|${latitude ?? ""}|${longitude ?? ""}`;
