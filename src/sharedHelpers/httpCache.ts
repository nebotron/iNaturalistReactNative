import {
  CachesDirectoryPath, mkdir, readFile, unlink, writeFile,
} from "@dr.pogodin/react-native-fs";
import { onlineManager } from "@tanstack/react-query";
import { NativeModules } from "react-native";
import { MMKV } from "react-native-mmkv";

// A disk cache under fetch: every successful JSON GET is saved, and served
// again when the app is offline or the request fails to reach the server. It
// keeps whatever was recently viewed (Explore's tabs, the map's place, taxa,
// users...) usable offline without each screen saving its own results. Online,
// requests go to the network first, unless the caller marked the request's
// signal with preferCachedResponse and a fresh enough copy is cached. A signal
// marked with requireNetworkResponse never gets a cached response.
//
// This is the only cache JSON responses go into: on iOS, React Native's
// networking is patched to keep them out of NSURLCache
// (RCTHTTPRequestHandler willCacheResponse), which would otherwise store each
// one again and serve it on its own for as long as the API's max-age allows.

// Entries not fetched or read for this long are dropped
export const HTTP_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Least recently used entries are dropped past these
const MAX_ENTRIES = 500;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
// A response larger than this isn't worth a slot
const MAX_ENTRY_BYTES = 4 * 1024 * 1024;
// Reads and writes arriving together save their index entries once
const INDEX_WRITE_DELAY_MS = 1000;

// Responses that hand out credentials are never written to disk
const UNCACHEABLE_URL = /api_token|oauth|\/token\b|jwt/i;

const HTTP_CACHE_PATH = `${CachesDirectoryPath}/inatHttpCache`;

// Header set on responses served from the cache, holding when they were fetched
export const CACHED_AT_HEADER = "x-inat-cached-at";

// Signals of requests that take any cached response over the network, or one
// no older than maxAgeMs. useAuthenticatedQuery and
// useAuthenticatedInfiniteQuery mark theirs, show what comes back and fetch
// the latest in the background. Marking the signal rather than the request
// lets callers opt in through inatjs, which passes the signal on but not
// custom headers.
const cacheFirstSignals = new WeakMap<AbortSignal, number>( );
export const preferCachedResponse = (
  signal: AbortSignal,
  maxAgeMs = Infinity,
) => {
  cacheFirstSignals.set( signal, maxAgeMs );
  return signal;
};

// Signals of requests that must never be answered from the cache, not even
// offline or when the network fails. Their responses are still saved.
const networkOnlySignals = new WeakSet<AbortSignal>( );
export const requireNetworkResponse = ( signal: AbortSignal ) => {
  networkOnlySignals.add( signal );
  return signal;
};

// Signals of requests that were answered from the cache, so a caller can show
// the cached results and fetch the latest in the background, with when they
// were fetched
const servedFromCacheSignals = new WeakMap<AbortSignal, number>( );
export const wasServedFromCache = ( signal: AbortSignal | undefined ) => (
  !!signal && servedFromCacheSignals.has( signal )
);

// Results fetched this recently aren't fetched again in the background
export const RECENT_RESULTS_MS = 10 * 60 * 1000;

// Whether a request was answered from the cache with a response old enough
// that the latest should be fetched in the background
export const shouldFetchLatest = ( signal: AbortSignal | undefined ) => {
  const fetchedAt = signal
    ? servedFromCacheSignals.get( signal )
    : undefined;
  return fetchedAt !== undefined && Date.now( ) - fetchedAt >= RECENT_RESULTS_MS;
};

interface IndexEntry {
  // Name of the file holding the body
  file: string;
  // When the response was fetched
  fetchedAt: number;
  // When it was last fetched or served
  usedAt: number;
  bytes: number;
  contentType: string;
  // Hash of the body, so fetching the same response again doesn't rewrite it.
  // Missing on entries saved before it was kept.
  bodyHash?: string;
}

type Index = Record<string, IndexEntry>;

interface HttpCacheStore {
  read: ( file: string ) => Promise<string>;
  write: ( file: string, body: string ) => Promise<void>;
  remove: ( file: string ) => Promise<void>;
  clear: ( ) => Promise<void>;
}

// iOS reads and writes the bodies natively (TextFile.m). react-native-fs
// passes file contents as base64, so through it every body is converted to
// UTF-8 and base64 in JavaScript, which cost Explore up to half its JS time.
// Android has no TextFile module yet and keeps using react-native-fs.
const { TextFile } = NativeModules as {
  TextFile?: {
    readUtf8: ( path: string ) => Promise<string>;
    writeUtf8: ( path: string, contents: string ) => Promise<void>;
  };
};

// Bodies read and written since the last takeHttpCacheStats, for the
// http_cache_summary log line (httpCacheStats.ts). Lengths are in characters.
// unchanged counts responses identical to the cached copy, which aren't
// written again.
interface Tally { n: number; chars: number; ms: number; maxMs: number }
interface HttpCacheStats {
  native: boolean;
  read: Tally;
  write: Tally;
  unchanged: Tally;
  // The unchanged responses by endpoint, to say which queries could go longer
  // between fetches: 8,134 of 12,122 were identical to the cached copy Dec 22-24
  unchangedByEndpoint: Record<string, { n: number; chars: number }>;
  failures: number;
}

const emptyTally = ( ): Tally => ( {
  n: 0, chars: 0, ms: 0, maxMs: 0,
} );
const emptyStats = ( ): HttpCacheStats => ( {
  native: !!TextFile,
  read: emptyTally( ),
  write: emptyTally( ),
  unchanged: emptyTally( ),
  unchangedByEndpoint: {},
  failures: 0,
} );

let stats = emptyStats( );
let statsListener: ( ( ) => void ) | undefined;
// Characters of bodies written since launch, for perf_disk (diskWriteStats.ts),
// which sets them against the bytes the process wrote
let writtenCharsTotal = 0;
export const httpCacheWrittenChars = ( ) => writtenCharsTotal;

export const takeHttpCacheStats = ( ): HttpCacheStats => {
  const taken = stats;
  stats = emptyStats( );
  return taken;
};

// Called after every body read or written, so the summary can be logged
// without a timer. Set by httpCacheStats.ts, since this module can't import
// the logger.
export const setHttpCacheStatsListener = ( listener: ( ) => void ) => {
  statsListener = listener;
};

const timed = async <T>(
  kind: "read" | "write",
  operation: ( ) => Promise<T>,
  chars: ( result: T ) => number,
): Promise<T> => {
  const start = Date.now( );
  try {
    const result = await operation( );
    const ms = Date.now( ) - start;
    const tally = stats[kind];
    tally.n += 1;
    tally.chars += chars( result );
    tally.ms += ms;
    tally.maxMs = Math.max( tally.maxMs, ms );
    if ( kind === "write" ) writtenCharsTotal += chars( result );
    return result;
  } catch ( error ) {
    stats.failures += 1;
    throw error;
  } finally {
    statsListener?.( );
  }
};

const fileStore: HttpCacheStore = {
  read: file => timed(
    "read",
    ( ) => ( TextFile
      ? TextFile.readUtf8( `${HTTP_CACHE_PATH}/${file}` )
      : readFile( `${HTTP_CACHE_PATH}/${file}`, "utf8" ) ),
    body => body.length,
  ),
  write: ( file, body ) => timed(
    "write",
    async ( ) => {
      if ( TextFile ) {
        // Creates the directory itself
        await TextFile.writeUtf8( `${HTTP_CACHE_PATH}/${file}`, body );
      } else {
        await mkdir( HTTP_CACHE_PATH );
        await writeFile( `${HTTP_CACHE_PATH}/${file}`, body, "utf8" );
      }
    },
    ( ) => body.length,
  ),
  remove: async file => {
    await unlink( `${HTTP_CACHE_PATH}/${file}` ).catch( ( ) => undefined );
  },
  clear: async ( ) => {
    await unlink( HTTP_CACHE_PATH ).catch( ( ) => undefined );
  },
};

// cyrb53: a fast 53-bit string hash, for file names. The index keeps the full
// key, so a collision only costs a miss.
/* eslint-disable no-bitwise */
const hash = ( str: string ) => {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for ( let i = 0; i < str.length; i += 1 ) {
    const ch = str.charCodeAt( i );
    h1 = Math.imul( h1 ^ ch, 2654435761 );
    h2 = Math.imul( h2 ^ ch, 1597334677 );
  }
  h1 = Math.imul( h1 ^ ( h1 >>> 16 ), 2246822507 ) ^ Math.imul( h2 ^ ( h2 >>> 13 ), 3266489909 );
  h2 = Math.imul( h2 ^ ( h2 >>> 16 ), 2246822507 ) ^ Math.imul( h1 ^ ( h1 >>> 13 ), 3266489909 );
  return ( 4294967296 * ( 2097151 & h2 ) + ( h1 >>> 0 ) ).toString( 36 );
};
/* eslint-enable no-bitwise */

type HeadersLike = Headers | Record<string, string> | [string, string][] | undefined;

const getHeader = ( headers: HeadersLike, name: string ): string | null => {
  if ( !headers ) return null;
  if ( typeof ( headers as Headers ).get === "function" ) {
    return ( headers as Headers ).get( name );
  }
  const lower = name.toLowerCase( );
  const entries = Array.isArray( headers )
    ? headers
    : Object.entries( headers );
  return entries.find( ( [key] ) => key.toLowerCase( ) === lower )?.[1] ?? null;
};

// Who a request is made as, so one account's results are never served to
// another. Only the user ID is kept, never the token.
export const requesterOf = ( authorization: string | null | undefined ): string => {
  if ( !authorization ) return "none";
  const payload = authorization.replace( /^Bearer\s+/i, "" ).split( "." )[1];
  if ( !payload ) return `token:${hash( authorization )}`;
  try {
    const base64 = payload.replace( /-/g, "+" ).replace( /_/g, "/" )
      .padEnd( Math.ceil( payload.length / 4 ) * 4, "=" );
    const json = JSON.parse( global.atob( base64 ) );
    if ( json.user_id ) return `user:${json.user_id}`;
    if ( json.application ) return `app:${json.application}`;
  } catch {
    // Not a JWT we can read
  }
  return `token:${hash( authorization )}`;
};

// The cache key for a request, or null if it isn't one to cache. inatjs
// sends a long GET as a POST with X-HTTP-Method-Override, so those count too,
// keyed by their body.
const describeRequest = (
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): string | null => {
  const request = typeof input === "object" && "url" in input && !( input instanceof URL )
    ? input as Request
    : undefined;
  const url = request?.url ?? String( input );
  if ( !/^https?:\/\//.test( url ) || UNCACHEABLE_URL.test( url ) ) return null;
  const headers = ( init?.headers ?? request?.headers ) as HeadersLike;
  const method = ( init?.method ?? request?.method ?? "GET" ).toUpperCase( );
  const override = getHeader( headers, "X-HTTP-Method-Override" )?.toUpperCase( );
  const isGet = method === "GET" || ( method === "POST" && override === "GET" );
  if ( !isGet ) return null;
  const body = init?.body;
  if ( body != null && typeof body !== "string" ) return null;
  const requester = requesterOf( getHeader( headers, "Authorization" ) );
  return [requester, url, body].filter( Boolean ).join( " " );
};

// A key's host and path with anything that could be an ID or a username taken
// out, for the log
export const endpointOf = ( key: string ): string => {
  const [, host = "", path = ""] = key.split( " " )[1]?.match( /^https?:\/\/([^/?]+)([^?#]*)/ ) ?? [];
  const segments = path.split( "/" ).map( ( segment, i, all ) => (
    /^(v\d+|[a-z_]*)$/.test( segment ) && ( !/^(users|people)$/.test( all[i - 1] ) || segment === "me" )
      ? segment
      : ":id"
  ) );
  return `${host}${segments.join( "/" )}`;
};

const ANONYMOUS_PREFIX = `${requesterOf( null )} `;

// What an anonymous request's key asks for, whoever made it
const resourceOf = ( key: string ) => (
  key.startsWith( ANONYMOUS_PREFIX )
    ? key.slice( ANONYMOUS_PREFIX.length )
    : null
);

interface Options {
  fetch: typeof fetch;
  store?: HttpCacheStore;
  storage?: MMKV;
  isOnline?: ( ) => boolean;
  indexWriteDelayMs?: number;
  onError?: ( message: string, error: unknown ) => void;
}

interface HttpCache {
  fetch: typeof fetch;
  clear: ( ) => Promise<void>;
  // Saves changed index entries now rather than after the write delay
  flush: ( ) => void;
}

// The index is stored an entry at a time, each with its request key under its
// file's name, so using one entry doesn't rewrite the other 499
const ENTRY_PREFIX = "entry:";
// Where the whole index used to be stored as one value
const OLD_INDEX_KEY = "index";

// The logger can't be imported here, since it imports inatjs, which has to
// load after the cache is installed
let errorHandler: ( message: string, error: unknown ) => void = ( ) => undefined;
export const setHttpCacheErrorHandler = ( handler: typeof errorHandler ) => {
  errorHandler = handler;
};

export const createHttpCache = ( {
  fetch: networkFetch,
  store = fileStore,
  storage = new MMKV( { id: "http-cache" } ),
  isOnline = ( ) => onlineManager.isOnline( ),
  indexWriteDelayMs = INDEX_WRITE_DELAY_MS,
  onError = ( message, error ) => errorHandler( message, error ),
}: Options ): HttpCache => {
  let index: Index | undefined;
  let indexTimer: ReturnType<typeof setTimeout> | undefined;
  // Keys of entries changed since they were last stored
  const unsavedKeys = new Set<string>( );

  const storeEntry = ( key: string, entry: IndexEntry ) => {
    storage.set( `${ENTRY_PREFIX}${entry.file}`, JSON.stringify( { key, ...entry } ) );
  };

  const parse = <T>( json: string | undefined ): T | null => {
    try {
      return JSON.parse( json ?? "null" ) as T;
    } catch {
      return null;
    }
  };

  const loadIndex = ( ): Index => {
    if ( storage.contains( OLD_INDEX_KEY ) ) {
      const oldIndex = parse<Index>( storage.getString( OLD_INDEX_KEY ) ) ?? {};
      Object.entries( oldIndex ).forEach( ( [key, entry] ) => storeEntry( key, entry ) );
      // Last, so that being killed partway leaves it to be done again
      storage.delete( OLD_INDEX_KEY );
    }
    const loaded: Index = {};
    storage.getAllKeys( ).forEach( storageKey => {
      if ( !storageKey.startsWith( ENTRY_PREFIX ) ) return;
      const stored = parse<IndexEntry & { key: string }>( storage.getString( storageKey ) );
      if ( !stored ) return;
      const { key, ...entry } = stored;
      loaded[key] = entry;
    } );
    return loaded;
  };

  const getIndex = ( ): Index => {
    if ( !index ) index = loadIndex( );
    return index;
  };

  const flush = ( ) => {
    clearTimeout( indexTimer );
    indexTimer = undefined;
    unsavedKeys.forEach( key => {
      const entry = getIndex( )[key];
      if ( entry ) storeEntry( key, entry );
    } );
    unsavedKeys.clear( );
  };

  const scheduleEntryWrite = ( key: string ) => {
    unsavedKeys.add( key );
    if ( indexTimer ) return;
    indexTimer = setTimeout( flush, indexWriteDelayMs );
  };

  const drop = ( key: string ) => {
    const entries = getIndex( );
    const entry = entries[key];
    if ( !entry ) return;
    delete entries[key];
    // Another key could have been given the same file since
    if ( !Object.values( entries ).some( other => other.file === entry.file ) ) {
      storage.delete( `${ENTRY_PREFIX}${entry.file}` );
      store.remove( entry.file ).catch( error => onError( "remove", error ) );
    }
  };

  // Drops the expired, then the least recently used past the limits
  const prune = ( ) => {
    const entries = getIndex( );
    const now = Date.now( );
    Object.entries( entries ).forEach( ( [key, entry] ) => {
      if ( now - entry.usedAt >= HTTP_CACHE_TTL_MS ) drop( key );
    } );
    const newestFirst = Object.entries( entries ).sort( ( a, b ) => b[1].usedAt - a[1].usedAt );
    let totalBytes = 0;
    newestFirst.forEach( ( [key, entry], i ) => {
      totalBytes += entry.bytes;
      if ( i >= MAX_ENTRIES || totalBytes > MAX_TOTAL_BYTES ) drop( key );
    } );
  };

  const save = async ( key: string, body: string, contentType: string ) => {
    if ( body.length > MAX_ENTRY_BYTES ) return;
    const file = `${hash( key )}.json`;
    const bodyHash = hash( body );
    const existing = getIndex( )[key];
    // The cache wrote 9 bodies for every one it read (6,706 writes, 146M
    // chars, Nov 29 - Dec 1), many of them the same response fetched again.
    // An identical body is already on disk, so only its times change.
    if (
      existing
      && existing.bodyHash === bodyHash
      && existing.bytes === body.length
      && existing.contentType === contentType
    ) {
      const now = Date.now( );
      existing.fetchedAt = now;
      existing.usedAt = now;
      stats.unchanged.n += 1;
      stats.unchanged.chars += body.length;
      const endpoint = endpointOf( key );
      const byEndpoint = stats.unchangedByEndpoint[endpoint] ?? { n: 0, chars: 0 };
      byEndpoint.n += 1;
      byEndpoint.chars += body.length;
      stats.unchangedByEndpoint[endpoint] = byEndpoint;
      statsListener?.( );
      scheduleEntryWrite( key );
      return;
    }
    try {
      await store.write( file, body );
    } catch ( error ) {
      onError( "write", error );
      return;
    }
    const now = Date.now( );
    getIndex( )[key] = {
      file,
      fetchedAt: now,
      usedAt: now,
      bytes: body.length,
      contentType,
      bodyHash,
    };
    prune( );
    scheduleEntryWrite( key );
  };

  // When an anonymous request misses, the key of the latest response to the
  // same request made as someone. A signed-in user's requests go out without
  // a token once it expires and can't be refreshed, as when they've been
  // offline for an hour, and would otherwise miss everything they viewed.
  // Signing out clears the cache, so whoever the response was fetched as is
  // the person using the app.
  const keyForAnonymous = ( key: string ): string | null => {
    const resource = resourceOf( key );
    if ( !resource ) return null;
    const suffix = ` ${resource}`;
    const latest = Object.entries( getIndex( ) ).reduce<[string, IndexEntry] | null>(
      ( best, entry ) => (
        entry[0] !== key
        && entry[0].endsWith( suffix )
        && ( !best || entry[1].fetchedAt > best[1].fetchedAt )
          ? entry
          : best
      ),
      null,
    );
    return latest?.[0] ?? null;
  };

  // The cached response, if there is one. With maxAgeMs, only one fetched
  // within it. With anyRequester, an anonymous
  // request can be answered with a response fetched as the user.
  const serve = async (
    requestKey: string,
    { maxAgeMs, anyRequester = false }: { maxAgeMs?: number; anyRequester?: boolean } = {},
  ): Promise<Response | null> => {
    let key = requestKey;
    if ( anyRequester && !getIndex( )[key] ) key = keyForAnonymous( key ) ?? key;
    const entry = getIndex( )[key];
    if ( !entry ) return null;
    const age = Date.now( ) - entry.fetchedAt;
    if ( age >= HTTP_CACHE_TTL_MS ) {
      drop( key );
      return null;
    }
    if ( maxAgeMs !== undefined && age >= maxAgeMs ) return null;
    let body: string;
    try {
      body = await store.read( entry.file );
    } catch {
      // The OS can clear the caches directory
      drop( key );
      return null;
    }
    entry.usedAt = Date.now( );
    scheduleEntryWrite( key );
    return new Response( body, {
      status: 200,
      headers: {
        "Content-Type": entry.contentType,
        [CACHED_AT_HEADER]: String( entry.fetchedAt ),
      },
    } );
  };

  // Saves the body once the caller reads it, rather than reading it twice
  const saveWhenRead = ( response: Response, key: string, contentType: string ) => {
    const readText = response.text.bind( response );
    let saved = false;
    response.text = async ( ) => {
      const body = await readText( );
      if ( !saved ) {
        saved = true;
        save( key, body, contentType ).catch( error => onError( "save", error ) );
      }
      return body;
    };
  };

  const cachedFetch = async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ): Promise<Response> => {
    const key = describeRequest( input, init );
    if ( !key ) return networkFetch( input, init );

    const signal = init?.signal ?? undefined;
    const networkOnly = !!signal && networkOnlySignals.has( signal );
    const served = ( cached: Response | null ) => {
      if ( cached && signal ) {
        servedFromCacheSignals.set(
          signal,
          Number( cached.headers.get( CACHED_AT_HEADER ) ) || 0,
        );
      }
      return cached;
    };

    // Offline, a request would only fail, perhaps after a long wait
    if ( networkOnly ) {
      // Straight to the network
    } else if ( !isOnline( ) ) {
      const cached = served( await serve( key, { anyRequester: true } ) );
      if ( cached ) return cached;
    } else if ( signal && cacheFirstSignals.has( signal ) ) {
      const cached = served( await serve( key, { maxAgeMs: cacheFirstSignals.get( signal ) } ) );
      if ( cached ) return cached;
    }

    let response: Response;
    try {
      response = await networkFetch( input, init );
    } catch ( error ) {
      // Couldn't reach the server, or timed out
      const cached = networkOnly
        ? null
        : served( await serve( key, { anyRequester: true } ) );
      if ( cached ) return cached;
      throw error;
    }

    const contentType = response.headers?.get?.( "Content-Type" ) ?? "";
    if ( response.status === 200 && /json/i.test( contentType ) ) {
      saveWhenRead( response, key, contentType );
    }
    return response;
  };

  const clear = async ( ) => {
    clearTimeout( indexTimer );
    indexTimer = undefined;
    index = {};
    unsavedKeys.clear( );
    storage.clearAll( );
    await store.clear( ).catch( error => onError( "clear", error ) );
  };

  return { fetch: cachedFetch as typeof fetch, clear, flush };
};

let installed: HttpCache | undefined;

// Replaces the global fetch with the cached one. Has to run before anything
// keeps its own reference to fetch, as inatjs does when it's first imported.
export const installHttpCache = ( options: Partial<Options> = {} ) => {
  if ( installed || typeof global.fetch !== "function" ) return installed;
  installed = createHttpCache( { fetch: global.fetch.bind( global ), ...options } );
  global.fetch = installed.fetch;
  return installed;
};

export const clearHttpCache = async ( ) => {
  await installed?.clear( );
};
