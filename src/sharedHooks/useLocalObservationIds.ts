import { RealmContext } from "providers/contexts";
import { useMemo, useSyncExternalStore } from "react";
import type Realm from "realm";
import type { RealmObservation, RealmTaxon } from "realmModels/types";
import type { MyObservationsSort } from "sharedHelpers/observationsSort";
import {
  OBSERVATIONS_SORT,
  observationSortToRealmSort,
} from "sharedHelpers/observationsSort";
import { TAXON_AND_DESCENDANTS_QUERY } from "sharedHelpers/taxonomicSort";
import useMemoWhileFocused from "sharedHooks/useMemoWhileFocused";
import useSubjectDistances, { sortBySubjectDistance } from "sharedHooks/useSubjectDistances";

const { useRealm } = RealmContext;

type ObservationIds = { uuid: string }[];
type ObservationResults = Realm.Results<RealmObservation>;

const readIds = ( results: ObservationResults ): ObservationIds => {
  const ids: ObservationIds = [];
  for ( let i = 0; i < results.length; i += 1 ) {
    ids.push( { uuid: results[i].uuid } );
  }
  return ids;
};

// The list after a Realm change set: deletions are indexes into the old list,
// insertions into the new one (a move is reported as one of each), so taking
// the deletions out from the end and putting the insertions in from the start
// gives the new list without reading anything that didn't change.
export const applyObservationIdChanges = (
  ids: ObservationIds,
  results: { length: number; [index: number]: { uuid: string } },
  changes: Pick<Realm.CollectionChangeSet, "insertions" | "deletions">,
): ObservationIds => {
  if ( changes.insertions.length === 0 && changes.deletions.length === 0 ) return ids;
  const next = ids.slice( );
  [...changes.deletions].sort( ( a, b ) => b - a ).forEach( index => {
    next.splice( index, 1 );
  } );
  [...changes.insertions].sort( ( a, b ) => a - b ).forEach( index => {
    next.splice( index, 0, { uuid: results[index].uuid } );
  } );
  return next;
};

// Whether a list read earlier still matches the collection, as far as can be
// told without reading it all: what a write between the read and the listener
// being added would most likely change.
const sameEnds = ( ids: ObservationIds, results: ObservationResults ) => (
  ids.length === results.length
  && ( ids.length === 0 || (
    ids[0].uuid === results[0].uuid
    && ids[ids.length - 1].uuid === results[results.length - 1].uuid
  ) )
);

// How long a list nobody is showing is kept up to date. Going back to the tabs
// builds My Observations again, and reading every uuid again was up to 3 of 5
// JS samples in a slow return from Notifications (perf_transition_js, Dec 25).
const KEEP_UNUSED_MS = 5 * 60 * 1000;

// The uuids of a query's observations, read in full once and then kept up to
// date from Realm's change sets. Re-reading every observation on every change
// was 17 of the 56 samples in the heaviest JS stacks leaving Group Photos
// (perf_transition_js, Dec 2-5): an import saves its observations one after
// another with My Observations on screen.
const createIdsStore = (
  realm: Realm,
  results: ObservationResults,
  keyPaths: string[],
) => {
  let ids = readIds( results );
  const subscribers = new Set<( ) => void>( );
  let listening = false;
  let superseded = false;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  const publish = ( next: ObservationIds ) => {
    if ( next === ids ) return;
    ids = next;
    subscribers.forEach( notify => notify( ) );
  };
  const listener: Realm.CollectionChangeCallback<RealmObservation> = ( collection, changes ) => {
    if ( changes.insertions.length === 0 && changes.deletions.length === 0 ) {
      // Called once when added, with no changes: catch up on a write made
      // between reading the list and listening, which no change set reports
      if ( !sameEnds( ids, collection ) ) publish( readIds( collection ) );
      return;
    }
    const next = applyObservationIdChanges( ids, collection, changes );
    // Never trust a list that has drifted from what it mirrors
    publish( next.length === collection.length
      ? next
      : readIds( collection ) );
  };
  const release = ( ) => {
    clearTimeout( releaseTimer );
    if ( !listening || subscribers.size > 0 ) return;
    listening = false;
    if ( !realm.isClosed ) results.removeListener( listener );
  };
  return {
    // Whether the list can be shown again: kept up to date since it was read,
    // and not behind a write whose change set is still to come
    isCurrent: ( ) => listening && !realm.isClosed && sameEnds( ids, results ),
    // Another list took this one's place: don't keep it once it's unused
    supersede: ( ) => {
      superseded = true;
      release( );
    },
    getSnapshot: ( ) => ids,
    subscribe: ( notify: ( ) => void ) => {
      subscribers.add( notify );
      clearTimeout( releaseTimer );
      if ( !listening ) {
        results.addListener( listener, keyPaths );
        listening = true;
      }
      return ( ) => {
        subscribers.delete( notify );
        if ( subscribers.size > 0 ) return;
        if ( superseded ) release( );
        else releaseTimer = setTimeout( release, KEEP_UNUSED_MS );
      };
    },
  };
};

let lastStore: {
  realm: Realm;
  sortBy?: MyObservationsSort;
  taxonId?: number;
  store: ReturnType<typeof createIdsStore>;
} | null = null;

// Query for observations of a taxon and its descendants. Taxa cached before
// list requests asked for ancestor_ids have none, so an iconic taxon like Aves
// also matches by the iconic_taxon_name that every cached taxon has.
const taxonQuery = ( realm: Realm, taxonId: number ): [string, ...( number | string )[]] => {
  const taxon = realm.objectForPrimaryKey<RealmTaxon>( "Taxon", taxonId );
  return taxon?.isIconic && taxon.name
    ? [
      `${TAXON_AND_DESCENDANTS_QUERY} OR taxon.iconic_taxon_name == $1`,
      taxonId,
      taxon.name,
    ]
    : [TAXON_AND_DESCENDANTS_QUERY, taxonId];
};

const idsStoreFor = ( realm: Realm, sortBy?: MyObservationsSort, taxonId?: number ) => {
  if (
    lastStore
    && lastStore.realm === realm
    && lastStore.sortBy === sortBy
    && lastStore.taxonId === taxonId
    && lastStore.store.isCurrent( )
  ) return lastStore.store;
  const observations = realm.objects<RealmObservation>( "Observation" );
  const results = ( taxonId
    ? observations.filtered( ...taxonQuery( realm, taxonId ) )
    : observations )
    .filtered( "_deleted_at == nil OR _pending_deletion == false OR _pending_deletion == nil" )
    .sorted( sortBy
      ? [observationSortToRealmSort( sortBy )]
      : [["_created_at", true]] );
  // widening this beyond uuid means more frequent re-renders for every consumer,
  // so we only do it when we need a local sort applied to the results
  const store = createIdsStore( realm, results, sortBy
    ? ["uuid", "_created_at", "observed_on_string"]
    : ["uuid"] );
  lastStore?.store.supersede( );
  lastStore = {
    realm, sortBy, taxonId, store,
  };
  return store;
};

// taxonId limits the results to that taxon and its descendants, like the API's taxon_id
const useLocalObservationIds = ( sortBy?: MyObservationsSort, taxonId?: number ) => {
  const realm = useRealm( );
  const store = useMemo(
    ( ) => idsStoreFor( realm, sortBy, taxonId ),
    [realm, sortBy, taxonId],
  );
  const realmOrderedIds = useSyncExternalStore( store.subscribe, store.getSnapshot );

  const bySubjectDistance = sortBy === OBSERVATIONS_SORT.SUBJECT_DISTANCE_NEAREST;
  const subjectDistances = useSubjectDistances( bySubjectDistance );

  // The local sort goes through every observation, so not for a screen nobody
  // is looking at
  return useMemoWhileFocused( ( ) => {
    if ( bySubjectDistance ) return sortBySubjectDistance( realmOrderedIds, subjectDistances );
    return realmOrderedIds;
  }, [realmOrderedIds, bySubjectDistance, subjectDistances] );
};

export default useLocalObservationIds;
