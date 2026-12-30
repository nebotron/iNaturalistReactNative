import { MMKV } from "react-native-mmkv";
import type Realm from "realm";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "realmSpace" );

const MIN_COMPACT_BYTES = 10 * 1024 * 1024;
const MIN_FREE_FRACTION = 0.3;
const SAMPLED_ROWS = 100;
const LARGEST_FIELDS = 15;

const INTERVAL_MS = 24 * 60 * 60 * 1000;
const LOGGED_AT_KEY = "loggedAt";
const store = new MMKV( { id: "realm-contents-log" } );

// How full the file was when this launch first opened it, before any compaction
let atOpen: { realmOpenBytes: number; realmUsedBytes: number } | null = null;

// Realm calls this when the file is first opened in a launch. Compacting has to
// happen then: done later it invalidates every live object on screen. Only when
// enough of the file is free to be worth rewriting it, so most launches do no
// more than this check.
export const shouldCompactRealm = ( totalBytes: number, usedBytes: number ): boolean => {
  atOpen = { realmOpenBytes: totalBytes, realmUsedBytes: usedBytes };
  const compact = totalBytes >= MIN_COMPACT_BYTES
    && ( totalBytes - usedBytes ) / totalBytes > MIN_FREE_FRACTION;
  if ( compact ) logger.infoWithExtra( "realm_compacting", atOpen );
  return compact;
};

type Schemas = Record<string, Realm.CanonicalObjectSchema>;

// Bytes of data in a value, leaving out what Realm adds to store it
const valueBytes = ( value: unknown ): number => {
  if ( value === null || value === undefined ) return 0;
  if ( typeof value === "string" ) return value.length;
  return typeof value === "boolean"
    ? 1
    : 8;
};

// Adds the bytes in each of a row's fields to totals, by path from the table,
// going into embedded objects (an observation's photos) but not linked ones
// (its taxon), which are rows of their own
const addRowBytes = (
  row: Record<string, unknown>,
  path: string,
  schema: Realm.CanonicalObjectSchema,
  schemas: Schemas,
  totals: Record<string, number>,
) => {
  Object.entries( schema.properties ).forEach( ( [name, property] ) => {
    if ( property.type === "linkingObjects" ) return;
    const value = row[property.mapTo ?? name];
    if ( value === null || value === undefined ) return;
    const fieldPath = `${path}.${name}`;
    const target = schemas[property.objectType ?? ""];
    const items = property.type === "list"
      ? Array.from( value as Iterable<unknown> )
      : [value];
    items.forEach( item => {
      if ( target?.embedded && item ) {
        addRowBytes( item as Record<string, unknown>, fieldPath, target, schemas, totals );
      } else {
        totals[fieldPath] = ( totals[fieldPath] ?? 0 ) + valueBytes( item );
      }
    } );
  } );
};

const toKB = ( entries: [string, number][] ) => JSON.stringify( Object.fromEntries(
  entries
    .sort( ( a, b ) => b[1] - a[1] )
    .map( ( [name, bytes] ) => [name, Math.round( bytes / 1024 )] ),
) );

// What the database holds: rows per table, and an estimate of the data in each
// table and its largest fields, from up to SAMPLED_ROWS evenly spread rows, as
// reading them all would hold up the JS thread. Far less data than
// realmUsedBytes means Realm's own overhead, or tables no longer in the schema.
// As JSON, since the log's extra takes only primitives.
export const getRealmContents = ( realm: Realm ) => {
  const schemas: Schemas = Object.fromEntries(
    realm.schema.map( schema => [schema.name, schema] ),
  );
  const rows: Record<string, number> = {};
  const fields: Record<string, number> = {};
  Object.values( schemas ).filter( schema => !schema.embedded ).forEach( schema => {
    const objects = realm.objects( schema.name );
    const { length } = objects;
    rows[schema.name] = length;
    const step = Math.max( 1, Math.ceil( length / SAMPLED_ROWS ) );
    const sample: Record<string, number> = {};
    let sampled = 0;
    for ( let i = 0; i < length; i += step ) {
      addRowBytes(
        objects[i] as unknown as Record<string, unknown>,
        schema.name,
        schema,
        schemas,
        sample,
      );
      sampled += 1;
    }
    Object.entries( sample ).forEach( ( [path, bytes] ) => {
      fields[path] = ( bytes / sampled ) * length;
    } );
  } );

  // An embedded object's fields count towards the field that holds it
  const tables: Record<string, number> = {};
  Object.entries( fields ).forEach( ( [path, bytes] ) => {
    const [table, field, inside] = path.split( "." );
    const name = inside
      ? `${table}.${field}`
      : table;
    tables[name] = ( tables[name] ?? 0 ) + bytes;
  } );

  return {
    ...atOpen,
    rows: JSON.stringify( rows ),
    tablesKB: toKB( Object.entries( tables ).filter( ( [, bytes] ) => bytes >= 1024 ) ),
    largestFieldsKB: toKB(
      Object.entries( fields ).sort( ( a, b ) => b[1] - a[1] ).slice( 0, LARGEST_FIELDS ),
    ),
    // Saved by a search or suggestion and not used by anything saved since
    unlinkedTaxa: realm.objects( "Taxon" )
      .filtered( "@links.@count == 0 AND birdCodes.@count == 0" ).length,
    unlinkedUsers: realm.objects( "User" )
      .filtered( "@links.@count == 0 AND signedIn != true" ).length,
    oldestLocationPoint: ( realm.objects( "LocationHistoryPoint" )
      .min( "recordedAt" ) as Date | undefined )?.toISOString( ) ?? null,
  };
};

// At most once a day, for when the app goes to the background
export const logRealmContents = ( realm?: Realm | null ) => {
  if ( !realm || realm.isClosed ) return;
  const startedAt = Date.now( );
  const sinceLast = startedAt - ( store.getNumber( LOGGED_AT_KEY ) ?? 0 );
  // Negative if the clock has been set back since
  if ( sinceLast >= 0 && sinceLast < INTERVAL_MS ) return;
  try {
    const contents = getRealmContents( realm );
    logger.infoWithExtra( "realm_contents", { ...contents, ms: Date.now( ) - startedAt } );
    store.set( LOGGED_AT_KEY, startedAt );
  } catch ( error ) {
    logger.error( "logRealmContents failed", error );
  }
};
