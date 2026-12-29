import type { ListRenderItemInfo } from "@shopify/flash-list";
import { useQueryClient } from "@tanstack/react-query";
import ExploreFlashList from "components/Explore/components/ExploreFlashList";
import type { Lifer } from "components/LifeList/LiferGridItem";
import { LiferGridItem } from "components/LifeList/LiferGridItem";
import { ActivityIndicator } from "components/SharedComponents";
import { View } from "components/styledComponents";
import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from "react";
import afterNextDraw from "sharedHelpers/afterNextDraw";
import { useAuthenticatedQuery, useGridLayout, useTranslation } from "sharedHooks";
import useActiveTabPress from "sharedHooks/useActiveTabPress";
import type { LifeListSort } from "stores/createLayoutSlice";

import { lifeListCacheKey, readCachedLifeList, syncLifeList } from "./lifeListCache";
import { fetchSpeciesCounts, readSpeciesCounts } from "./lifeListSpeciesCounts";

interface Props {
  canFetch?: boolean;
  isConnected: boolean;
  queryParams: Record<string, unknown>;
  handleUpdateCount: ( view: string, count: number ) => void;
  sortBy?: LifeListSort;
  // Room for the old Explore header that overlays the list
  paddingTop?: number;
  // See CustomFlashList
  scrollRestoreKey?: string;
}

interface Row {
  lifer: Lifer;
  caption: string | null;
}

// Newest first, or oldest first; a species with no date goes last either way.
const byDateAdded = ( lifers: Lifer[], newestFirst: boolean ): Lifer[] => [...lifers].sort(
  ( a, b ) => {
    if ( !a.observed_on || !b.observed_on ) {
      return Number( !a.observed_on ) - Number( !b.observed_on );
    }
    return newestFirst
      ? b.observed_on.localeCompare( a.observed_on )
      : a.observed_on.localeCompare( b.observed_on );
  },
);

// Fewest or most observations on iNaturalist first; species whose count hasn't
// arrived yet go last, newest first among themselves.
const bySpeciesCount = (
  lifers: Lifer[],
  counts: Map<number, number>,
  rarestFirst: boolean,
): Lifer[] => {
  const countOf = ( lifer: Lifer ) => ( lifer.speciesId === null
    ? undefined
    : counts.get( lifer.speciesId ) );
  return [...lifers].sort( ( a, b ) => {
    const countA = countOf( a );
    const countB = countOf( b );
    if ( countA === undefined || countB === undefined ) {
      return Number( countA === undefined ) - Number( countB === undefined );
    }
    return rarestFirst
      ? countA - countB
      : countB - countA;
  } );
};

const QUERY_KEY = "exploreLifeList";

// Every matching observation, grouped by species and keeping the earliest, so
// each species appears once with the date it was first observed. Sorted by
// that date or by how often the species is observed on all of iNaturalist, and
// cached locally and synced incrementally like My Lifers.
const LifeListView = ( {
  canFetch,
  isConnected,
  queryParams,
  handleUpdateCount,
  paddingTop = 0,
  scrollRestoreKey,
  sortBy = "date_added_newest",
}: Props ) => {
  const { t } = useTranslation( );
  const { flashListStyle, gridItemStyle, numColumns } = useGridLayout( );
  const queryClient = useQueryClient( );
  const cacheKey = lifeListCacheKey( queryParams );
  // What a first sync has found so far, so it doesn't sit on a spinner.
  const [progress, setProgress] = useState<{ key: string; lifers: Lifer[] } | null>( null );
  // The list saved on the phone, read once the screen has been drawn
  const [saved, setSaved] = useState<{ key: string; lifers: Lifer[] } | null>( null );
  const savedLifers = saved?.key === cacheKey
    ? saved.lifers
    : null;
  const activeKeyRef = useRef( cacheKey );
  useEffect( ( ) => {
    activeKeyRef.current = cacheKey;
    return ( ) => { activeKeyRef.current = ""; };
  }, [cacheKey] );

  const { data, isFetching, refetch } = useAuthenticatedQuery(
    [QUERY_KEY, cacheKey],
    optsWithAuth => syncLifeList( queryParams, optsWithAuth, {
      onProgress: lifers => {
        if ( activeKeyRef.current === cacheKey ) setProgress( { key: cacheKey, lifers } );
      },
      shouldStop: ( ) => activeKeyRef.current !== cacheKey,
    } ),
    {
      // The sync takes over what was read
      enabled: !!canFetch && !!savedLifers,
      // Has its own cache, which the sync brings up to date
      cacheFirst: false,
    },
  );

  const canSync = !!canFetch && !!savedLifers;
  const handleTabPress = useCallback( ( ) => {
    // A sync already running carries on
    if ( canSync ) refetch( { cancelRefetch: false } );
  }, [canSync, refetch] );
  useActiveTabPress( handleTabPress );

  useEffect( ( ) => {
    if ( savedLifers ) return ( ) => undefined;
    return afterNextDraw( ( ) => {
      // Already in memory when returning to a list opened recently, though
      // the query doesn't find it until the sign-in check is done
      const [, inMemory] = queryClient
        .getQueriesData<Lifer[]>( { queryKey: [QUERY_KEY, cacheKey] } )
        .find( ( [, lifers] ) => lifers ) ?? [];
      setSaved( {
        key: cacheKey,
        lifers: inMemory ?? readCachedLifeList( cacheKey, !!canFetch ),
      } );
    } );
  }, [cacheKey, canFetch, queryClient, savedLifers] );

  const lifers = useMemo( ( ) => {
    const partial = isFetching && progress?.key === cacheKey
      ? progress.lifers
      : [];
    const known = data ?? savedLifers ?? [];
    return partial.length > known.length
      ? partial
      : known;
  }, [cacheKey, data, isFetching, progress, savedLifers] );
  const isLoading = isFetching || ( !data && !savedLifers );

  const sortsByCount = sortBy === "rarest" || sortBy === "most_common";
  // Saved counts sort the list offline, and while fresher ones load
  const savedCounts = useMemo( ( ) => ( sortsByCount
    ? readSpeciesCounts( )
    : null ), [sortsByCount] );
  const [fetchedCounts, setFetchedCounts] = useState<Map<number, number> | null>( null );
  // Changes only when a species joins or leaves the list, not on every page of
  // a sync that finds nothing new
  const speciesIdsKey = useMemo( ( ) => Array.from( new Set(
    lifers.map( lifer => lifer.speciesId ).filter( ( id ): id is number => id !== null ),
  ) ).sort( ).join( "," ), [lifers] );
  useEffect( ( ) => {
    let cancelled = false;
    if ( sortsByCount && canFetch && speciesIdsKey ) {
      fetchSpeciesCounts( speciesIdsKey.split( "," ).map( Number ), {
        onProgress: counts => { if ( !cancelled ) setFetchedCounts( counts ); },
        shouldStop: ( ) => cancelled,
      } ).then( counts => { if ( !cancelled ) setFetchedCounts( counts ); } );
    }
    return ( ) => { cancelled = true; };
  }, [canFetch, sortsByCount, speciesIdsKey] );
  const speciesCounts = fetchedCounts ?? savedCounts;

  const rows: Row[] = useMemo( ( ) => {
    if ( sortsByCount ) {
      const counts = speciesCounts ?? new Map<number, number>( );
      return bySpeciesCount( lifers, counts, sortBy === "rarest" ).map( lifer => {
        const count = lifer.speciesId === null
          ? undefined
          : counts.get( lifer.speciesId );
        return {
          lifer,
          caption: count === undefined
            ? null
            : t( "X-Observations", { count } ),
        };
      } );
    }
    return byDateAdded( lifers, sortBy !== "date_added_oldest" )
      .map( lifer => ( { lifer, caption: lifer.observed_on } ) );
  }, [lifers, sortBy, sortsByCount, speciesCounts, t] );

  useEffect( ( ) => {
    if ( !isLoading || lifers.length > 0 ) handleUpdateCount( "lifelist", lifers.length );
  }, [handleUpdateCount, isLoading, lifers.length] );

  const contentContainerStyle = useMemo( ( ) => ( {
    ...flashListStyle,
    paddingTop,
  } ), [flashListStyle, paddingTop] );

  // Still loading with some species already shown: the sort can put new ones
  // anywhere, so the spinner goes at the top rather than in the footer. The
  // empty list already shows its own spinner.
  const showHeaderSpinner = isFetching && lifers.length > 0;
  const listHeader = useMemo( ( ) => ( showHeaderSpinner
    ? (
      <View className="items-center py-4">
        <ActivityIndicator size={25} testID="LifeListView.loading" />
      </View>
    )
    : null ), [showHeaderSpinner] );

  return (
    <ExploreFlashList
      canFetch={canFetch}
      contentContainerStyle={contentContainerStyle}
      data={rows}
      fetchNextPage={( ) => undefined}
      // The header shows the spinner instead
      hideLoadingWheel
      isFetchingNextPage={isLoading}
      ListHeaderComponent={listHeader}
      isConnected={isConnected}
      keyExtractor={( item: Row ) => item.lifer.uuid}
      layout="grid"
      numColumns={numColumns}
      scrollRestoreKey={scrollRestoreKey}
      renderItem={( { item }: ListRenderItemInfo<Row> ) => (
        <LiferGridItem item={item.lifer} caption={item.caption} style={gridItemStyle} />
      )}
      totalResults={isLoading && lifers.length === 0
        ? null
        : lifers.length}
      testID="ExploreLifeListAnimatedList"
    />
  );
};

export default LifeListView;
