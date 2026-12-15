import type { QueryClient } from "@tanstack/react-query";
import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NearbyCoords } from "components/Explore/helpers/buildQueryParams";
import { excludesSpecies } from "components/Explore/helpers/buildQueryParams";
import {
  ExcludedSavedSearchError,
  referencedSavedSearches,
  resolveExcludedSpeciesIds,
} from "components/Explore/helpers/excludedSpecies";
import savedSearchKey from "components/Explore/helpers/savedSearchKey";
import { getJWT } from "components/LoginSignUp/AuthenticationService";
import type { ExploreSearch } from "providers/ExploreContext";
import { defaultExploreFilters } from "providers/ExploreContext";
import { useEffect, useState } from "react";
import { RECENT_RESULTS_MS } from "sharedHelpers/httpCache";
import {
  PERSISTED_QUERY_META,
  PERSISTED_QUERY_TTL_MS,
  readPersistedQuery,
  readPersistedQueryUpdatedAt,
} from "sharedHelpers/persistedQueries";
import { superFavedIds } from "stores/createSuperFavesSlice";
import useStore from "stores/useStore";

// Please don't change these to aliased paths or the e2e mocks will not get used
import fetchCoarseUserLocation from "../../../sharedHelpers/fetchCoarseUserLocation";
import { getLatestTrackedLocation } from "../../../sharedHelpers/locationHistoryTracker";

interface Options {
  // Re-resolve each time a search is applied, not just on mount
  searchCount: number;
  // Offline, a saved search's species come from the HTTP cache, or failing
  // that, the ones last resolved
  offline: boolean;
  // Nearby for the current search, also used for a nearby saved search
  nearbyCoords?: NearbyCoords;
  currentUserId?: number | null;
  enabled?: boolean;
}

interface ExcludedSpecies {
  // Whether the search leaves any species out at all
  active: boolean;
  // The latest resolved, or while they're resolved again, the ones resolved
  // before (in memory or saved to disk). Undefined until any are known, or
  // when resolving failed and the saved ones can't stand in.
  ids?: number[];
  // Why they couldn't be resolved, e.g. a MissingSavedSearchError
  error: Error | null;
}

const fetchNearbyCoords = async ( ): Promise<NearbyCoords | undefined> => {
  const location = await getLatestTrackedLocation( ) ?? await fetchCoarseUserLocation( );
  return typeof location?.latitude === "number"
    ? { lat: location.latitude, lng: location.longitude }
    : undefined;
};

// When each exclusion was last resolved without error, per QueryClient, so
// only what this run of the app resolved counts, never what's read from disk
const resolvedAtByClient = new WeakMap<QueryClient, Map<string, number>>( );
const resolvedAtFor = ( queryClient: QueryClient ) => {
  let resolvedAt = resolvedAtByClient.get( queryClient );
  if ( !resolvedAt ) {
    resolvedAt = new Map( );
    resolvedAtByClient.set( queryClient, resolvedAt );
  }
  return resolvedAt;
};

// Failures the saved species can stand in for: being offline or the request
// failing, rather than the search itself being unresolvable
const canUseSavedSpecies = ( error: Error ) => !( error instanceof ExcludedSavedSearchError )
  || error.reason === "offline";

// The species a search leaves out (see excludedSpecies), fetched again each
// time the search is applied so they're up to date
const useExcludedSpecies = (
  search: Pick<ExploreSearch, "filters">,
  {
    searchCount, offline, nearbyCoords, currentUserId, enabled = true,
  }: Options,
): ExcludedSpecies => {
  const savedSearches = useStore( state => state.exploreSavedSearches.searches );
  const active = excludesSpecies( search );
  const savedSearchName = search.filters.excludeSpeciesInSavedSearch ?? null;
  // Editing, renaming or deleting a referenced saved search changes the key
  const referenced = referencedSavedSearches( search, savedSearches )
    .map( saved => `${saved.name}:${savedSearchKey( saved )}` );

  // What the exclusion is. Where Nearby is, whether the app is offline and
  // how many times the search was applied only change when it's fetched again,
  // so the results saved for it are found again, offline too, after leaving
  // Explore (e.g. for Audio ID) or restarting
  const queryKey = [
    "excludedSpecies",
    savedSearchName,
    referenced,
    currentUserId,
  ];
  const refetchWhen = JSON.stringify( [
    searchCount,
    offline,
    nearbyCoords?.lat,
    nearbyCoords?.lng,
  ] );
  const queryClient = useQueryClient( );
  const resolvedAt = resolvedAtFor( queryClient );
  const queryHash = hashKey( queryKey );
  // Species resolved this recently, e.g. by the Explore just left to open a
  // hotspot's link, are applied straight away rather than resolved again,
  // which can take seconds. Decided once, when the screen mounts.
  const [reusedHash] = useState( ( ) => {
    const at = resolvedAt.get( queryHash );
    return at !== undefined
      && Date.now( ) - at < RECENT_RESULTS_MS
      && queryClient.getQueryData( queryKey ) !== undefined
      ? queryHash
      : null;
  } );
  const reused = reusedHash === queryHash;
  const [fetchedFor, setFetchedFor] = useState( refetchWhen );
  // Until the refetch below starts, an error is from the old request
  const refetchPending = fetchedFor !== refetchWhen;

  const {
    data, error, isFetchedAfterMount, isFetching, refetch,
  } = useQuery( {
    // The key holds the referenced saved searches rather than all of them, so
    // editing an unrelated one doesn't re-resolve
    // eslint-disable-next-line @tanstack/query/exhaustive-deps
    queryKey,
    queryFn: async ( ) => {
      // Offline too, so the request matches the one cached when the user
      // last viewed the search
      const apiToken = await getJWT( ).catch( ( ) => null );
      // Rebuilt from the key and what refetches it, so nothing else can
      // change the result
      try {
        const ids = await resolveExcludedSpeciesIds( {
          filters: { ...defaultExploreFilters, excludeSpeciesInSavedSearch: savedSearchName },
        }, {
          savedSearches,
          apiToken,
          currentUserId,
          superFavedIds: superFavedIds( useStore.getState( ).superFaves ),
          offline,
          getNearbyCoords: async ( ) => nearbyCoords ?? fetchNearbyCoords( ),
        } );
        resolvedAt.set( queryHash, Date.now( ) );
        return ids;
      } catch ( resolveError ) {
        resolvedAt.delete( queryHash );
        throw resolveError;
      }
    },
    enabled: active && enabled,
    // Resolved again each time Explore opens, unless it was resolved in the
    // last few minutes, with the saved copy applied meanwhile
    refetchOnMount: reused
      ? false
      : "always",
    meta: PERSISTED_QUERY_META,
    gcTime: PERSISTED_QUERY_TTL_MS,
    initialData: ( ) => readPersistedQuery( queryKey ) as number[] | undefined,
    initialDataUpdatedAt: ( ) => readPersistedQueryUpdatedAt( queryKey ),
    // A missing saved search won't appear on a retry
    retry: false,
  } );

  useEffect( ( ) => {
    if ( !refetchPending ) return;
    setFetchedFor( refetchWhen );
    if ( active && enabled ) refetch( );
  }, [refetchPending, refetchWhen, active, enabled, refetch] );

  const settled = ( isFetchedAfterMount || reused ) && !isFetching && !refetchPending;
  // While they're resolved again, and offline or when the request fails, the
  // species resolved last time, as React Query keeps them, so the results
  // shown for them stay up rather than a spinner (or an error)
  const usable = !error || ( data && canUseSavedSpecies( error ) );
  return {
    active,
    ids: usable
      ? data
      : undefined,
    error: settled && !usable
      ? error
      : null,
  };
};

export default useExcludedSpecies;
