import type Realm from "realm";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "realmSpace" );

const MIN_COMPACT_BYTES = 10 * 1024 * 1024;
const MIN_FREE_FRACTION = 0.3;
const SAMPLED_OBSERVATIONS = 200;

interface RealmContents {
  realmOpenBytes?: number;
  realmUsedBytes?: number;
  realmRows?: string;
  realmPerObservation?: string;
}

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

// Rows per table, and how many embedded objects (photos, identifications...)
// an observation holds on average, which can't be queried for a count of their
// own. As JSON, since the log's extra takes only primitives.
export const getRealmContents = ( realm?: Realm | null ): RealmContents => {
  if ( !realm || realm.isClosed ) return { ...atOpen };
  const rows: Record<string, number> = {};
  realm.schema.forEach( ( { name, embedded } ) => {
    if ( !embedded ) rows[name] = realm.objects( name ).length;
  } );

  const observations = realm.objects( "Observation" );
  const lists = Object.entries(
    realm.schema.find( ( { name } ) => name === "Observation" )?.properties ?? {},
  ).filter( ( [, property] ) => property.type === "list" ).map( ( [name] ) => name );
  // Evenly spread, as reading every observation would hold up the JS thread
  const step = Math.max( 1, Math.ceil( observations.length / SAMPLED_OBSERVATIONS ) );
  const totals: Record<string, number> = {};
  let sampled = 0;
  for ( let i = 0; i < observations.length; i += step ) {
    const observation = observations[i] as unknown as Record<string, { length: number }>;
    lists.forEach( name => { totals[name] = ( totals[name] ?? 0 ) + observation[name].length; } );
    sampled += 1;
  }
  return {
    ...atOpen,
    realmRows: JSON.stringify( rows ),
    realmPerObservation: JSON.stringify( Object.fromEntries(
      Object.entries( totals ).map( ( [name, total] ) => [
        name, Math.round( ( total / sampled ) * 100 ) / 100,
      ] ),
    ) ),
  };
};
