import { useNetInfo } from "@react-native-community/netinfo";
import { placeUnsyncedAndUploads } from "components/MyObservations/helpers/iconicTaxaSections";
import moveSkippedToTop from "components/MyObservations/helpers/moveSkippedToTop";
import { RealmContext } from "providers/contexts";
import { useMyObservations } from "providers/MyObservationsContext";
import { useMemo } from "react";
import type { RealmObservation } from "realmModels/types";
import {
  OBSERVATIONS_SORT,
  observationSortToRealmSort,
} from "sharedHelpers/observationsSort";
import { useCurrentUser } from "sharedHooks";
import useLocalObservationIds from "sharedHooks/useLocalObservationIds";
import useStore from "stores/useStore";

import useServerOrderedObservations from "./useServerOrderedObservations";

const { useQuery, useRealm } = RealmContext;

const NOOP_REFETCH = ( ) => undefined;
const NOOP_FETCH_NEXT_PAGE = ( ) => undefined;

interface UseMyObservationsQueryResult {
  observationIds: { uuid: string }[];
  isServerAuthoritative: boolean;
  isLoading: boolean;
  isFetchingNextPage: boolean;
  error: Error | null;
  totalResults?: number;
  refetch: ( ) => void;
  fetchNextPage: ( ) => void;
}

// We want to preserve offline behavior for the default sort (created at, desc) so a user can see
// and interact with their obs offline. This hook uses selected sort and/or an active taxon search
// to determine whether Realm or the server should be the authoritative source of a user's
// observations (unsynced obs are always merged in at the top regardless of source).
//
// Offline, a taxon search is answered from the observations saved in Realm instead.
//
// Logged-out users can never have server-ordered observations, since they can't upload until
// they log in, so a non-default sort is applied to their local observations instead.

const useMyObservationsQuery = ( ): UseMyObservationsQueryResult => {
  const { state } = useMyObservations( );
  const realm = useRealm( );
  const currentUser = useCurrentUser( );
  const { isConnected } = useNetInfo( );
  const isDefaultSort = state.observationsSort === OBSERVATIONS_SORT.DATE_UPLOADED_NEWEST;
  const hasActiveSearch = !!state.searchedTaxon;
  // Subject distance only exists in local photo EXIF, so it's always sorted locally
  const isLocalOnlySort = state.observationsSort === OBSERVATIONS_SORT.SUBJECT_DISTANCE_NEAREST;
  const isOfflineSearch = hasActiveSearch && !!currentUser && isConnected === false;
  const sortLocally = !isDefaultSort
    && ( !currentUser || isLocalOnlySort || isOfflineSearch );
  const isServerAuthoritative = ( !isDefaultSort || hasActiveSearch )
    && !!currentUser && !isLocalOnlySort && !isOfflineSearch;

  const localObservationIds = useLocalObservationIds(
    sortLocally
      ? state.observationsSort
      : undefined,
    // The server does the searching otherwise
    isLocalOnlySort || isOfflineSearch
      ? state.searchedTaxon?.id
      : undefined,
  );

  const {
    observationIds: serverObservationIds,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    error,
    totalResults,
    fetchNextPage,
    refetch,
  } = useServerOrderedObservations( {
    sortBy: state.observationsSort,
    taxonId: state.searchedTaxon?.id,
    enabled: isServerAuthoritative,
  } );

  // if we want obs from the server, local, unsynced obs are merged in, ordered by the same sort
  const unsyncedSort = observationSortToRealmSort( state.observationsSort );
  const unsyncedObs = useQuery<{ uuid: string }>(
    {
      type: "Observation",
      query: observations => observations
        .filtered(
          "needs_sync == true AND "
          + "(_deleted_at == nil OR _pending_deletion == false OR _pending_deletion == nil)",
        )
        .sorted( [unsyncedSort] ),
      keyPaths: ["uuid", "_created_at", "observed_on_string"],
    },
    [unsyncedSort[0], unsyncedSort[1]],
  );

  const unsyncedObservationIds = useMemo(
    ( ) => unsyncedObs.map( ( { uuid } ) => ( { uuid } ) ),
    [unsyncedObs],
  );

  // dedupe in case any locally unsynced obs also exist in the server results
  const sortedObservationIds = useMemo( ( ) => {
    if ( !isServerAuthoritative ) return localObservationIds;
    const unsyncedUuids = new Set( unsyncedObservationIds.map( o => o.uuid ) );
    const serverIds = serverObservationIds.filter( o => !unsyncedUuids.has( o.uuid ) );
    return placeUnsyncedAndUploads( {
      sort: state.observationsSort,
      sectionUuids: serverIds.map( o => o.uuid ),
      hasMore: hasNextPage,
      unsyncedUuids: unsyncedObservationIds.map( o => o.uuid ),
      uploadUuids: [],
      getObservationByUuid: uuid => realm
        .objectForPrimaryKey<RealmObservation>( "Observation", uuid ),
    } ).map( uuid => ( { uuid } ) );
  }, [
    isServerAuthoritative,
    localObservationIds,
    unsyncedObservationIds,
    serverObservationIds,
    state.observationsSort,
    hasNextPage,
    realm,
  ] );

  const skippedUploadUuids = useStore( store => store.skippedUploadUuids );
  const observationIds = useMemo(
    ( ) => moveSkippedToTop( sortedObservationIds, skippedUploadUuids ),
    [sortedObservationIds, skippedUploadUuids],
  );

  return {
    observationIds,
    isServerAuthoritative,
    isLoading: isServerAuthoritative
      ? isLoading
      : false,
    isFetchingNextPage: isServerAuthoritative
      ? isFetchingNextPage
      : false,
    error: isServerAuthoritative
      ? error
      : null,
    totalResults: isServerAuthoritative
      ? totalResults
      : undefined,
    // pagination only applies to the server-authoritative case; the default sort is handled by
    // useInfiniteObservationsScroll, and locally-sorted data for logged-out users loads from Realm
    refetch: isServerAuthoritative
      ? refetch
      : NOOP_REFETCH,
    fetchNextPage: isServerAuthoritative
      ? fetchNextPage
      : NOOP_FETCH_NEXT_PAGE,
  };
};

export default useMyObservationsQuery;
