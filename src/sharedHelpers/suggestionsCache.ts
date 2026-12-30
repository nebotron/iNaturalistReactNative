import { MMKV } from "react-native-mmkv";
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
const SWEPT_AT_KEY = "__sweptAt";
const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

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

const tallyEntries = ( keys: string[] ) => {
  const sizes = keys.map( key => key.length + ( store.getString( key )?.length ?? 0 ) );
  return {
    count: keys.length,
    kb: Math.round( sizes.reduce( ( sum, size ) => sum + size, 0 ) / 1024 ),
    largestKB: Math.round( sizes.reduce( ( max, size ) => Math.max( max, size ), 0 ) / 1024 ),
  };
};

// Eviction only reaches entries in the key index, so one missing from it would
// stay forever. Deletes those, and logs what the cache holds: its file kept
// over 8 MB in use (mmkv_trim, Dec 28-30) when 300 entries should take about 5.
// Reads every entry, so it runs at most once a day, on leaving the app.
export function sweepSuggestionsCache( ): void {
  try {
    const sinceLast = Date.now( ) - ( store.getNumber( SWEPT_AT_KEY ) ?? 0 );
    // Negative if the clock has been set back since
    if ( sinceLast >= 0 && sinceLast < SWEEP_INTERVAL_MS ) return;

    const indexed = new Set( getKeyIndex( ) );
    const entryKeys = store.getAllKeys( )
      .filter( key => key !== KEY_INDEX_KEY && key !== SWEPT_AT_KEY );
    const orphanKeys = entryKeys.filter( key => !indexed.has( key ) );
    const keptKeys = entryKeys.filter( key => indexed.has( key ) );
    const orphans = tallyEntries( orphanKeys );
    const offline = tallyEntries( keptKeys.filter( key => key.startsWith( "offline|" ) ) );
    const online = tallyEntries( keptKeys.filter( key => !key.startsWith( "offline|" ) ) );

    orphanKeys.forEach( key => store.delete( key ) );
    store.set( SWEPT_AT_KEY, Date.now( ) );
    // trimMmkvFiles skips a file whose size hasn't changed, and deleting
    // entries doesn't change it
    if ( orphanKeys.length > 0 ) store.trim( );

    logger.info( `cv_cache_sweep indexed=${indexed.size} `
      + `orphans=${orphans.count} orphanKB=${orphans.kb} `
      + `online=${online.count} onlineKB=${online.kb} onlineMaxKB=${online.largestKB} `
      + `offline=${offline.count} offlineKB=${offline.kb} offlineMaxKB=${offline.largestKB}` );
  } catch ( error ) {
    logger.error( "sweepSuggestionsCache failed", error );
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
