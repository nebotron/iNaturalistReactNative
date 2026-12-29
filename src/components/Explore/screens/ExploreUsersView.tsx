import type { ObserverCountsParams } from "api/observations";
import { fetchIdentifiers, fetchObservers } from "api/observations";
import type { ApiOpts } from "api/types";
import { IDENTIFIERS_TAB, OBSERVERS_TAB } from "appConstants/tabs";
import ExploreFlashList from "components/Explore/components/ExploreFlashList";
import type {
  ExploreBaseQueryParams,
} from "components/Explore/helpers/buildQueryParams";
import React, { useCallback, useEffect } from "react";
import User from "realmModels/User";
import { log } from "sharedHelpers/logger";
import useActiveTabPress from "sharedHooks/useActiveTabPress";
import useInfiniteScroll from "sharedHooks/useInfiniteScroll";
import type { ObserversSort } from "stores/createLayoutSlice";

const logger = log.extend( "ExploreUsersView" );

export type UsersTab = typeof OBSERVERS_TAB | typeof IDENTIFIERS_TAB;

// Sorted by species count, observations/observers gives each page's own size as
// total_results, which would end paging after the first page and miscount the
// observers. The first page asks for the real total too, in a request with no results,
// and later pages carry on while they come back full.
const fetchObserversBySpecies = async (
  params: ObserverCountsParams & { page: number; per_page: number },
  opts: ApiOpts,
) => {
  const [response, totalResponse] = await Promise.all( [
    fetchObservers( params, opts ),
    params.page === 1
      ? fetchObservers( { ...params, per_page: 0 }, opts )
      : null,
  ] );
  if ( !response ) return null;
  const fetched = ( params.page - 1 ) * params.per_page + response.results.length;
  const pageIsFull = response.results.length === params.per_page;
  return {
    ...response,
    total_results: totalResponse?.total_results ?? ( pageIsFull
      ? fetched + 1
      : fetched ),
  };
};

const TAB_CONFIG = {
  [OBSERVERS_TAB]: {
    queryKey: "exploreObservers",
    fetchUsers: fetchObservers,
    extraParams: {
      fields: {
        user: User.LIMITED_FIELDS,
      },
    },
  },
  [IDENTIFIERS_TAB]: {
    queryKey: "exploreIdentifiers",
    fetchUsers: fetchIdentifiers,
    extraParams: {
      fields: {
        identifications_count: true,
        user: User.LIMITED_FIELDS,
      },
    },
  },
};

interface Props {
  enabled: boolean;
  isConnected: boolean | null;
  params: ExploreBaseQueryParams;
  tab: UsersTab;
  // Only observers can be sorted
  observersSortBy?: ObserversSort;
  // Total from the list's own first page, so the header needs no extra request
  onCount?: ( count: number ) => void;
  // See CustomFlashList
  scrollRestoreKey?: string;
}

const ExploreUsersView = ( {
  enabled,
  isConnected,
  params,
  tab,
  observersSortBy = "observation_count",
  onCount,
  scrollRestoreKey,
}: Props ) => {
  const { queryKey, fetchUsers: fetchTabUsers, extraParams } = TAB_CONFIG[tab];
  const fetchUsers = tab === OBSERVERS_TAB && observersSortBy === "species_count"
    ? fetchObserversBySpecies
    : fetchTabUsers;

  const {
    data,
    fetchNextPage,
    isFetchingNextPage,
    refreshFirstPage,
    totalResults,
  } = useInfiniteScroll(
    queryKey,
    fetchUsers,
    {
      ...params,
      ...extraParams,
      ...( tab === OBSERVERS_TAB && { order_by: observersSortBy } ),
    },
    { enabled },
  );

  // The users shown stay while the new ones load, and if they can't be fetched
  const handleTabPress = useCallback( async ( ) => {
    if ( !enabled ) return;
    try {
      await refreshFirstPage( );
    } catch ( error ) {
      logger.warn( "Refresh failed, keeping the users shown", error );
    }
  }, [enabled, refreshFirstPage] );
  useActiveTabPress( handleTabPress );

  useEffect( ( ) => {
    if ( onCount && typeof totalResults === "number" ) onCount( totalResults );
  }, [totalResults, onCount] );

  return (
    <ExploreFlashList
      canFetch={enabled}
      data={data}
      fetchNextPage={fetchNextPage}
      hideLoadingWheel={!isFetchingNextPage}
      isFetchingNextPage={isFetchingNextPage}
      isConnected={isConnected}
      layout="user"
      scrollRestoreKey={scrollRestoreKey}
      totalResults={totalResults}
    />
  );
};

export default ExploreUsersView;
