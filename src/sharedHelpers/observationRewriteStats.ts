import { MMKV } from "react-native-mmkv";
import hashString from "sharedHelpers/hashString";

// Why observations fetched from the server are written to Realm again, for
// realm_write_summary (realmWriteStats.ts). They were 43% of the time in Realm
// writes (16 of 38 s, Dec 26-29), though a payload identical to the last one
// written is skipped (unchangedRemoteObservations.ts), and nothing said what
// differed. Counts only, and the names of fields, never their values.

// - new: not in Realm yet
// - changed: its payload differs from the last one written
// - unrecorded: in Realm, but with no last payload to compare with: written
//   some other way (an upload), or by an earlier build
// - unchanged: skipped
// - unchangedInList: skipped, a list's payload that agrees with the fuller one
//   last written
export type RewriteReason = "new" | "changed" | "unrecorded" | "unchanged" | "unchangedInList";

// The fields of a payload, each as a short hash of its value. A list is its
// length ("#") and its items' values for each field together ("[]").
type Digest = string | { [key: string]: Digest };

// Hashing every field costs about as much as hashing the payload, so only
// observations whose uuid hashes to a multiple of this are compared
const SAMPLE_EVERY = 4;
// Enough for "identifications[].user.login"
const MAX_DEPTH = 3;
// The store is cleared rather than left to grow past this, at up to ~10 KB each
const MAX_STORED = 200;
const TOP_FIELDS = 15;

const store = new MMKV( { id: "observation-field-hashes" } );

const isObject = ( value: unknown ): value is Record<string, unknown> => (
  typeof value === "object" && value !== null && !Array.isArray( value )
);

const digest = ( values: unknown[], depth = 0 ): Digest => {
  if ( values.length > 0 && values.every( value => Array.isArray( value ) ) ) {
    const items = values.flat( );
    const length = { "#": String( items.length ) };
    return items.length > 0
      ? { ...length, "[]": digest( items, depth ) }
      : length;
  }
  if ( depth < MAX_DEPTH && values.length > 0 && values.every( isObject ) ) {
    const keys = new Set( values.flatMap( value => Object.keys( value ) ) );
    return Object.fromEntries( [...keys].map( key => [
      key,
      digest( values.filter( value => key in value ).map( value => value[key] ), depth + 1 ),
    ] ) );
  }
  return hashString( JSON.stringify( values ) ).toString( 36 ).slice( -6 );
};

// Paths of the fields that differ. "+" and "-" mark one only the new or only
// the old payload has, as when a list and a detail screen ask for different
// fields; "#" a list whose length changed.
const differences = ( before: Digest, after: Digest, path = "" ): string[] => {
  if ( typeof before === "string" || typeof after === "string" ) {
    return before === after
      ? []
      : [path];
  }
  // Every field of the items would differ with it
  if ( before["#"] !== after["#"] ) return [`${path}#`];
  return [...new Set( [...Object.keys( before ), ...Object.keys( after )] )].flatMap( key => {
    let keyPath = path
      ? `${path}.${key}`
      : key;
    if ( key === "[]" ) keyPath = `${path}[]`;
    if ( !( key in before ) ) return [`+${keyPath}`];
    if ( !( key in after ) ) return [`-${keyPath}`];
    return differences( before[key], after[key], keyPath );
  } );
};

let reasons: Partial<Record<RewriteReason, number>> = {};
let compared = 0;
let fields: Record<string, number> = {};
let storedCount: number | undefined;
let listMismatches = 0;
let listUnrecorded = 0;
let listMismatchFields: Record<string, number> = {};

const readDigest = ( uuid: string ): Digest | null => {
  try {
    return JSON.parse( store.getString( uuid ) ?? "null" );
  } catch {
    return null;
  }
};

const saveDigest = ( key: string, value: Digest ) => {
  storedCount ??= store.getAllKeys( ).length;
  if ( store.getString( key ) === undefined ) {
    if ( storedCount >= MAX_STORED ) {
      store.clearAll( );
      storedCount = 0;
    }
    storedCount += 1;
  }
  store.set( key, JSON.stringify( value ) );
};

const tally = ( counts: Record<string, number>, names: string[] ) => names.forEach( name => {
  counts[name] = ( counts[name] ?? 0 ) + 1;
} );

const mostFrequent = ( counts: Record<string, number> ) => JSON.stringify( Object.fromEntries(
  Object.entries( counts )
    .sort( ( a, b ) => b[1] - a[1] )
    .slice( 0, TOP_FIELDS ),
) );

const compareFields = ( uuid: string, payload: object, reason: RewriteReason ) => {
  if ( hashString( uuid ) % SAMPLE_EVERY !== 0 ) return;
  const before = readDigest( uuid );
  const after = digest( [payload] );
  if ( before && reason === "changed" ) {
    compared += 1;
    tally( fields, differences( before, after ) );
  }
  saveDigest( uuid, after );
};

const listDigestKey = ( uuid: string ) => `${uuid}:list`;

// The list fields' values in a detail payload that was written, for naming the ones
// a list's payload disagrees with. Every one is kept, not a sample: they're only
// written for observations that were opened.
export const recordListFields = ( uuid: string, listValues: unknown ) => saveDigest(
  listDigestKey( uuid ),
  digest( [listValues] ),
);

// A list's payload that is written although a detail one was written last, or
// (listValues null) with no detail payload to compare it with. On Dec 31 builds
// unchangedInList never appeared for the user's own observations, though public
// ones all matched.
export const recordListMismatch = ( uuid: string, listValues: unknown ) => {
  if ( listValues === null ) {
    listUnrecorded += 1;
    return;
  }
  listMismatches += 1;
  const before = readDigest( listDigestKey( uuid ) );
  if ( before ) tally( listMismatchFields, differences( before, digest( [listValues] ) ) );
};

// Once per observation in a fetched list; one that was written, after its
// write has committed
export const recordObservationRewrite = (
  reason: RewriteReason,
  observation: { uuid?: string },
) => {
  reasons[reason] = ( reasons[reason] ?? 0 ) + 1;
  if ( !reason.startsWith( "unchanged" ) && observation.uuid ) {
    compareFields( observation.uuid, observation, reason );
  }
};

// The counts since the last call, as JSON strings since the log's extra takes
// only primitives. observationFields: how many of the observationsCompared had
// each field differ. listMismatches, listUnrecorded: changed payloads from a list
// with and without a detail payload to compare with, and listMismatchFields: how
// many of the former had each list field differ from it.
export const takeObservationRewriteStats = ( ) => {
  const taken = {
    observations: JSON.stringify( reasons ),
    observationsCompared: compared,
    observationFields: mostFrequent( fields ),
    listMismatches,
    listUnrecorded,
    listMismatchFields: mostFrequent( listMismatchFields ),
  };
  reasons = {};
  compared = 0;
  fields = {};
  listMismatches = 0;
  listUnrecorded = 0;
  listMismatchFields = {};
  return taken;
};
