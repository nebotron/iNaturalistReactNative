import { AppState } from "react-native";
import Config from "react-native-config";
import { MMKV } from "react-native-mmkv";

// Everything the app records in the log database (app log lines, crop and
// brightness logs) goes out through here, in one batch rather than a request
// each: a PATCH per top-level path, all sent together. Long and large, so the
// radio wakes rarely. The database allows unauthenticated writes, so no token.
// Native code has its own (AppLogBatch.h), as it logs before JS runs.
//
// This can't log: the logger itself sends through it.
const FLUSH_MS = 60_000;
const MAX_BATCH = 50;

interface Write {
  // null deletes the key
  value: unknown;
  urgent: boolean;
  json?: string;
  onSent?: ( ) => void;
}
interface WriteOptions {
  // Send now, with whatever is queued, and retry a few times
  urgent?: boolean;
  // Keep on disk until sent, so it goes out with the next launch if the app
  // dies first. Not needed where the caller keeps its own record.
  persist?: boolean;
  onSent?: ( ) => void;
}

let queue: Record<string, Record<string, Write>> = {};
let queued = 0;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
// Batches go one after another, so a retried old value can't land on a newer one
let sending: Promise<void> = Promise.resolve( );
const pending = new MMKV( { id: "firebase-batch-pending" } );

const enqueue = ( path: string, key: string, write: Write ) => {
  queue[path] ??= {};
  if ( !( key in queue[path] ) ) queued += 1;
  queue[path][key] = write;
};

const patch = async ( path: string, writes: [string, Write][] ): Promise<void> => {
  // One with something urgent gets a few retries rather than being dropped on
  // a transient network failure
  const maxAttempts = writes.some( ( [, write] ) => write.urgent )
    ? 3
    : 1;
  const body = JSON.stringify(
    Object.fromEntries( writes.map( ( [key, { value }] ) => [key, value] ) ),
  );
  for ( let attempt = 1; attempt <= maxAttempts; attempt += 1 ) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const response = await fetch( `${Config.CROP_LOG_FIREBASE_URL}/${path}.json`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body,
      } );
      if ( response.ok ) {
        writes.forEach( ( [, write] ) => write.onSent?.( ) );
        return;
      }
      if ( response.status === 400 ) {
        // One bad key or value fails them all, so send the rest without it
        if ( writes.length === 1 ) return;
        const middle = Math.ceil( writes.length / 2 );
        // eslint-disable-next-line no-await-in-loop
        await patch( path, writes.slice( 0, middle ) );
        // eslint-disable-next-line no-await-in-loop
        await patch( path, writes.slice( middle ) );
        return;
      }
    } catch {
      // Retried below, or given up on. Never rethrown: errors are reported
      // through here, so failing to send must stay silent.
    }
    if ( attempt < maxAttempts ) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise( resolve => { setTimeout( resolve, 500 * attempt ); } );
    }
  }
};

export const flushFirebaseWrites = ( ): Promise<void> => {
  clearTimeout( flushTimer );
  flushTimer = undefined;
  if ( queued === 0 ) return sending;
  const batch = queue;
  queue = {};
  queued = 0;
  sending = sending.then( async ( ) => {
    await Promise.all( Object.entries( batch ).map( async ( [path, writes] ) => {
      await patch( path, Object.entries( writes ) );
      Object.entries( writes ).forEach( ( [key, { json }] ) => {
        const id = `${path}/${key}`;
        // Unless written again meanwhile
        if ( json && pending.getString( id ) === json ) pending.delete( id );
      } );
    } ) );
  } );
  return sending;
};

// Queues `value` to be written at {CROP_LOG_FIREBASE_URL}/{path}/{key}
export const queueFirebaseWrite = (
  path: string,
  key: string,
  value: unknown,
  { urgent = false, persist = true, onSent }: WriteOptions = {},
) => {
  if ( !Config.CROP_LOG_FIREBASE_URL ) return;
  const id = `${path}/${key}`;
  const json = persist
    ? JSON.stringify( value )
    : undefined;
  if ( json ) pending.set( id, json );
  // An older value for the same key isn't owed any more
  else pending.delete( id );
  enqueue( path, key, {
    value, urgent, json, onSent,
  } );
  if ( urgent || queued >= MAX_BATCH ) {
    flushFirebaseWrites( );
  } else if ( AppState.currentState !== "background" ) {
    flushTimer ??= setTimeout( flushFirebaseWrites, FLUSH_MS );
  }
};

// How many persisted writes under this path the database hasn't confirmed yet
export const countPendingFirebaseWrites = ( path: string ): number => pending.getAllKeys( )
  .filter( id => id.startsWith( `${path}/` ) ).length;

// Send what a previous launch queued but never got out
const restore = ( store: MMKV, pathAndKey: ( id: string ) => [string, string] ) => {
  store.getAllKeys( ).forEach( id => {
    const json = store.getString( id );
    if ( store !== pending ) store.delete( id );
    try {
      const [path, key] = pathAndKey( id );
      const value = JSON.parse( json || "" );
      if ( store !== pending ) pending.set( `${path}/${key}`, json || "" );
      enqueue( path, key, { value, urgent: value?.level === "error", json } );
    } catch {
      store.delete( id );
    }
  } );
};
if ( Config.CROP_LOG_FIREBASE_URL ) {
  restore( pending, id => {
    const slash = id.indexOf( "/" );
    return [id.slice( 0, slash ), id.slice( slash + 1 )];
  } );
  // Where the app log kept its lines before it shared this queue
  restore( new MMKV( { id: "app-log-pending" } ), id => ["app_log", id] );
  flushFirebaseWrites( );
}

// iOS may suspend or kill the app once it's backgrounded.
// What's queued while backgrounded waits for a full batch, something urgent, or
// the next foreground, rather than waking the radio on a timer.
AppState.addEventListener( "change", state => {
  if ( state === "background" ) flushFirebaseWrites( );
  if ( state === "active" && queued > 0 ) {
    flushTimer ??= setTimeout( flushFirebaseWrites, FLUSH_MS );
  }
} );
