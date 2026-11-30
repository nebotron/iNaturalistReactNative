import {
  useNetInfo,
} from "@react-native-community/netinfo";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { FlashListRef } from "@shopify/flash-list";
import { useQueryClient } from "@tanstack/react-query";
import { LIMITED_TAXON_FIELDS } from "api/fields";
import { fetchSpeciesCounts } from "api/observations";
import type { ApiSpeciesCountDetails } from "api/types";
import { fetchTaxaObserved } from "api/users";
import noop from "lodash/noop";
import type { MyObservationsStackScreenProps } from "navigation/types";
import { RealmContext } from "providers/contexts";
import {
  MY_OBSERVATIONS_ACTION,
  useMyObservations,
} from "providers/MyObservationsContext";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RealmObservation } from "realmModels/types";
import { log } from "sharedHelpers/logger";
import type { MyObservationsSort } from "sharedHelpers/observationsSort";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import type { SPECIES_SORT } from "sharedHelpers/speciesSort";
import {
  earliestObservedOn,
  isSpeciesCountsSort,
  sortSpeciesCounts,
  speciesSortToSpeciesCountsParams,
  speciesSortToTaxaObservedParams,
} from "sharedHelpers/speciesSort";
import startupPerformanceTracker from "sharedHelpers/startupPerformanceTracker";
import {
  useCurrentUser,
  useInfiniteObservationsScroll,
  useInfiniteScroll,
  useLayoutPrefs,
  useNavigateToObsEdit,
  useObservationsUpdates,
  useStoredLayout,
} from "sharedHooks";
import {
  markCurrentUserSpeciesCountStale,
  setCurrentUserSpeciesCount,
} from "sharedHooks/useCurrentUserSpeciesCount";
import useFeatureFlag from "sharedHooks/useFeatureFlag";
import useObservationCounts from "sharedHooks/useObservationCounts";
import { FeatureFlag, selectFeatureFlagsSettled } from "stores/createFeatureFlagSlice";
import {
  UPLOAD_COMPLETE,
  UPLOAD_PENDING,
} from "stores/createUploadObservationsSlice";
import useStore, { zustandStorage } from "stores/useStore";
import type { SpeciesCount } from "types/sorting";

import FullScreenActivityIndicator from "./FullScreenActivityIndicator";
import { observationsFilterKey } from "./helpers/fetchAllObservations";
import useMyObservationsQuery from "./hooks/useMyObservationsQuery";
import useSyncObservations from "./hooks/useSyncObservations";
import useTaxonomicSortFetch from "./hooks/useTaxonomicSortFetch";
import useUploadObservations from "./hooks/useUploadObservations";
import MyObservationsEmptySimple from "./MyObservationsEmptySimple";
import MyObservationsSimple, {
  OBSERVATIONS_TAB,
  TAXA_TAB,
} from "./MyObservationsSimple";

const { useRealm } = RealmContext;

const logger = log.extend( "MyObservationsResults" );

// How long after mounting a layout may still restore the saved scroll offset
const RESTORE_WINDOW_MS = 5000;

export enum ACTIVE_SHEET {
  NONE = "NONE",
  LOGIN = "LOGIN",
  SORT = "SORT",
  VIEW_OPTIONS = "VIEW_OPTIONS",
}

const MyObservationsResults = ( ) => {
  const { isDefaultMode, loggedInWhileInDefaultMode } = useLayoutPrefs();
  const realm = useRealm( );
  const navigation = useNavigation<
    MyObservationsStackScreenProps<"MyObservationsResults">["navigation"]
  >( );
  const listRef = useRef<FlashListRef<RealmObservation>>( null );
  const taxaListRef = useRef<FlashListRef<SpeciesCount>>( null );
  const navigateToObsEdit = useNavigateToObsEdit( );

  const { state: myObsState, dispatch: myObsDispatch } = useMyObservations( );

  const uploadQueue = useStore( state => state.uploadQueue );
  const setStartUploadObservations = useStore( state => state.setStartUploadObservations );
  const addToUploadQueue = useStore( state => state.addToUploadQueue );
  const addTotalToolbarIncrements = useStore( state => state.addTotalToolbarIncrements );
  const startManualSync = useStore( state => state.startManualSync );
  const startAutomaticSync = useStore( state => state.startAutomaticSync );
  const myObsOffsetToRestore = useStore( state => state.myObsOffsetToRestore );
  const setMyObsOffset = useStore( state => state.setMyObsOffset );
  const clearMyObservationsViewState = useStore( state => state.clearMyObservationsViewState );
  const setMyObservationsClosedIconicTaxaCategories = useStore(
    state => state.setMyObservationsClosedIconicTaxaCategories,
  );
  const uploadStatus = useStore( state => state.uploadStatus );
  const justFinishedSignup: boolean = useStore( state => state.layout.justFinishedSignup );
  // As soon as we leave this screen, the user is no longer considered as just finished signup
  const setJustFinishedSignup = useStore( state => state.layout.setJustFinishedSignup );
  useEffect( ( ) => {
    const unsubscribe = navigation.addListener( "blur", ( ) => {
      setJustFinishedSignup( false );
    } );
    return unsubscribe;
  }, [navigation, setJustFinishedSignup] );

  const myObservationsSmallGridViewEnabled = useFeatureFlag(
    FeatureFlag.MyObservationsSmallGridViewEnabled,
  );
  const featureFlagsSettled = useStore( selectFeatureFlagsSettled );
  const { isConnected } = useNetInfo( );
  const {
    observationIds,
    isServerAuthoritative,
    isLoading: isLoadingFromQuery,
    isFetchingNextPage: isFetchingNextPageFromQuery,
    fetchNextPage: fetchNextPageFromQuery,
    refetch: refetchFromQuery,
    totalResults: searchTotalResults,
  } = useMyObservationsQuery( );
  const hasActiveSearch = !!myObsState.searchedTaxon;
  const showSearchOfflineNotice = hasActiveSearch && isConnected === false;
  const showSearchEmptyState = hasActiveSearch
    && isConnected !== false
    && !isLoadingFromQuery
    && observationIds.length === 0;
  const {
    numUnuploadedObservations,
    numObsMissingBasics,
    numObsMissingLocationOrDate,
    numUnuploadedObsNoTaxon,
  } = useObservationCounts( );
  const prevObservationsLength = useRef( observationIds.length );
  const { layout, writeLayoutToStorage } = useStoredLayout( "myObservationsLayout" );

  const currentUser = useCurrentUser( );
  const currentUserId = currentUser?.id;
  const canUpload = !!currentUser && !!isConnected;

  // If the current view mode becomes unavailable (feature flag disabled or logged out),
  // fall back to grid rather than getting stuck on an unrenderable view
  useEffect( ( ) => {
    const mapSignedOut = layout === "map" && !currentUser;
    const smallGridSignedOut = layout === "smallGrid" && !currentUser;
    const smallGridFlagDisabled = layout === "smallGrid"
      // smallGrid may be remotely enabled but locally disabled
      // wait for featureFlags to settle before any sideEffects
      && featureFlagsSettled
      && !myObservationsSmallGridViewEnabled;
    if ( mapSignedOut || smallGridSignedOut || smallGridFlagDisabled ) {
      clearMyObservationsViewState( );
      writeLayoutToStorage( "grid" );
    }
  }, [
    clearMyObservationsViewState,
    layout,
    myObservationsSmallGridViewEnabled,
    featureFlagsSettled,
    currentUser,
    writeLayoutToStorage,
  ] );

  // Scroll to the top when a sync pulls in observations we've never seen locally
  const scrollToTopForNewRemoteObs = useCallback( ( ) => {
    if ( isServerAuthoritative ) { return; }
    listRef.current?.scrollToOffset( { offset: 0, animated: true } );
    setMyObsOffset( 0 );
  }, [
    setMyObsOffset,
    isServerAuthoritative,
  ] );

  const { startUploadObservations } = useUploadObservations( canUpload );
  const { syncManually } = useSyncObservations(
    currentUserId,
    startUploadObservations,
    scrollToTopForNewRemoteObs,
  );

  const { refetch: refetchObservationsUpdates } = useObservationsUpdates( !!currentUser );

  const {
    fetchFromLastObservation,
    fetchNextPage,
    isFetchingNextPage,
    status,
    totalResults: totalResultsRemote,
  } = useInfiniteObservationsScroll( {
    params: {
      user_id: currentUserId,
    },
  } );

  const [openSheet, setOpenSheet] = useState<ACTIVE_SHEET>( ACTIVE_SHEET.NONE );

  const setSpeciesSortOptionId = ( value: SPECIES_SORT ) => {
    myObsDispatch( {
      type: MY_OBSERVATIONS_ACTION.SET_SPECIES_SORT,
      speciesSort: value,
    } );
  };

  const { prepareTaxonomicSort } = useTaxonomicSortFetch( );
  const searchedTaxonId = myObsState.searchedTaxon?.id;
  const isTaxonomicSort = myObsState.observationsSort === OBSERVATIONS_SORT.TAXONOMY;

  const setObservationsSortOptionId = async ( value: MyObservationsSort ) => {
    if (
      value === OBSERVATIONS_SORT.TAXONOMY
      && !( await prepareTaxonomicSort( searchedTaxonId ) )
    ) return;
    myObsDispatch( {
      type: MY_OBSERVATIONS_ACTION.SET_OBSERVATIONS_SORT,
      observationsSort: value,
    } );
  };

  // Searching for something else while in taxonomic order needs those observations downloaded
  // too. Also covers coming back to this screen, but only asks once per search
  const taxonomicFetchCheckedFilterKey = useStore( state => state.taxonomicFetchCheckedFilterKey );
  useEffect( ( ) => {
    if ( !isTaxonomicSort || !currentUserId || isConnected === false ) return;
    const filterKey = observationsFilterKey( { userId: currentUserId, taxonId: searchedTaxonId } );
    if ( filterKey === taxonomicFetchCheckedFilterKey ) return;
    prepareTaxonomicSort( searchedTaxonId );
  }, [
    currentUserId,
    isConnected,
    isTaxonomicSort,
    prepareTaxonomicSort,
    searchedTaxonId,
    taxonomicFetchCheckedFilterKey,
  ] );

  const updateObservationsView = ( value: string ) => {
    // Closed/expanded taxa categories belong to the view the user was in, so switching
    // views resets them. The map viewport is kept: going grid -> map should put the
    // user back where they left the map.
    if ( value !== layout ) {
      setMyObservationsClosedIconicTaxaCategories( new Set( ) );
    }
    writeLayoutToStorage( value );
  };

  const confirmInternetConnection = useCallback( ( ) => isConnected, [isConnected] );

  const confirmLoggedIn = useCallback( ( ) => {
    if ( !currentUser ) {
      setOpenSheet( ACTIVE_SHEET.LOGIN );
    }
    return currentUser;
  }, [currentUser] );

  const handleSyncButtonPress = useCallback( ( ) => {
    if ( !confirmLoggedIn( ) ) { return; }
    if ( !confirmInternetConnection( ) ) { return; }

    startManualSync( );
    syncManually( {} );
  }, [
    confirmLoggedIn,
    confirmInternetConnection,
    startManualSync,
    syncManually,
  ] );

  const handleIndividualUploadPress = useCallback( uuid => {
    const uploadExists = uploadQueue.includes( uuid );
    if ( uploadExists ) return;
    const observation = realm.objectForPrimaryKey<RealmObservation>( "Observation", uuid );
    if ( isDefaultMode && observation.missingBasics( ) ) {
      navigateToObsEdit( observation );
      return;
    }
    if ( !confirmLoggedIn( ) ) return;
    if ( !confirmInternetConnection( ) ) return;
    addTotalToolbarIncrements( observation );
    addToUploadQueue( uuid );
    if ( uploadStatus === UPLOAD_PENDING ) {
      setStartUploadObservations( );
    }
  }, [
    addTotalToolbarIncrements,
    addToUploadQueue,
    confirmInternetConnection,
    confirmLoggedIn,
    isDefaultMode,
    navigateToObsEdit,
    realm,
    setStartUploadObservations,
    uploadQueue,
    uploadStatus,
  ] );

  // 20241107 amanda - this seems to be a culprit for the tab bar being less
  // tappable sometimes, because automatic sync is still in progress and gets restarted
  // if a user toggles between tabs too quickly. using the isActive boolean should help
  useFocusEffect(
    // need to reset the state on a FocusEffect, not a blur listener, because
    // tab bar screens don't seem to blur
    useCallback( ( ) => {
      let isActive = true;
      let idleCallbackId = 0;
      if ( isActive ) {
        idleCallbackId = requestIdleCallback( ( ) => {
          startupPerformanceTracker.emitStartupTTI( {
            targetScreen: "MyObservations",
            loggedIn: !!currentUser,
          } );
        } );
        startAutomaticSync( );
      }
      return () => {
        isActive = false;
        if ( idleCallbackId ) { cancelIdleCallback( idleCallbackId ); }
      };
    }, [currentUser, startAutomaticSync] ),
  );

  const handlePullToRefresh = useCallback( async ( ) => {
    await syncManually( { skipUploads: true } );
    refetchObservationsUpdates( );
    if ( isServerAuthoritative ) {
      refetchFromQuery( );
    }
  }, [syncManually, refetchObservationsUpdates, isServerAuthoritative, refetchFromQuery] );

  // Scroll the list to the offset we need to restore, e.g. when you are
  // scrolled way down, edit an observation, and return. Entering ObsEdit
  // takes you into a parallel stack navigator, which will destroy MyObs, so
  // we need to keep track of the scroll offset manually.
  // Only for a few seconds: this runs on every layout and the offset stays
  // saved, so a later layout jumped the list back mid-scroll onto undrawn rows.
  const restoreUntil = useRef<number | null>( null );
  const scrollOffset = useRef( 0 );
  const repeatRestoreLogged = useRef( false );
  const restoreScrollOffset = useCallback( ( ) => {
    if ( !listRef.current || !myObsOffsetToRestore ) return;
    if ( restoreUntil.current === null ) {
      restoreUntil.current = Date.now( ) + RESTORE_WINDOW_MS;
    } else if ( Date.now( ) > restoreUntil.current ) {
      if ( !repeatRestoreLogged.current ) {
        repeatRestoreLogged.current = true;
        logger.info( "myobs_scroll_restore_repeat_skipped", {
          restoreTo: Math.round( myObsOffsetToRestore ),
          scrolledTo: Math.round( scrollOffset.current ),
        } );
      }
      return;
    }
    listRef.current.scrollToOffset( { offset: myObsOffsetToRestore } );
  }, [
    myObsOffsetToRestore,
  ] );

  // Scroll to the top whenever the active taxon search changes
  useEffect( ( ) => {
    if ( listRef.current ) {
      listRef.current.scrollToOffset( { offset: 0, animated: true } );
    }
  }, [myObsState.searchedTaxon?.id] );

  // API call fetching obs has completed but results are not yet stored in realm
  // for display here
  const showLoading = ( totalResultsRemote || 0 ) > 0 && observationIds.length === 0;

  // show empty screen instead of loading wheel...
  const showNoResults = !showLoading && (
    // ...if the user is not signed in, or...
    !currentUser
    // ...if the signed in user is offline and has no observations, or...
    || ( !isConnected && observationIds.length === 0 )
    // ...if signed in, online user requested their own obs for the first time
    //    and has 0 obs
    || status !== "pending"
  );

  // Keep track of the scroll offset so we can restore it when we mount
  // this component again after returning from ObsEdit
  const onScroll = ( scrollEvent: {
    nativeEvent: {
      contentOffset: {
        y: number;
      };
    };
  } ) => {
    scrollOffset.current = scrollEvent.nativeEvent.contentOffset.y;
    setMyObsOffset( scrollEvent.nativeEvent.contentOffset.y );
  };

  const numOfUserObservations = zustandStorage.getItem( "numOfUserObservations" );
  const numOfUserSpecies = zustandStorage.getItem( "numOfUserSpecies" );
  const [activeTab, setActiveTab] = useState( OBSERVATIONS_TAB );

  const { leafTaxonIds, numTotalTaxaLocal } = useMemo<{
    leafTaxonIds: number[];
    numTotalTaxaLocal: number | undefined;
  }>( () => {
    if ( currentUser ) {
      return { leafTaxonIds: [], numTotalTaxaLocal: undefined };
    }

    // Calculate obs and leaf taxa counts from local observations
    const distinctTaxonObs = realm.objects<RealmObservation>( "Observation" )
      .filtered( "taxon != null DISTINCT(taxon.id)" );
    const taxonIds: number[] = distinctTaxonObs
      .map( o => o.taxon?.id || 0 )
      .filter( Boolean );
    // A Set, not an array: the leaf filter below asks "is this id an ancestor
    // of anything?" once per distinct taxon, and Array.includes answers that by
    // scanning. A library with a few hundred taxa has tens of thousands of
    // ancestor ids between them, so the pair was quadratic and ran on the JS
    // thread — this screen carries the app log's worst freeze, a 31s ui_hang.
    const ancestorIds = new Set<number>( );
    distinctTaxonObs.forEach( o => {
      // We're filtering b/c for taxa above species level, the taxon's own
      // ID is included in ancestor ids for some reason (this is a bug...
      // somewhere)
      ( o.taxon?.ancestor_ids || [] ).forEach( id => {
        if ( Number( id ) !== Number( o.taxon?.id ) ) { ancestorIds.add( Number( id ) ); }
      } );
    } );
    const leafTaxonIds = taxonIds.filter( taxonId => !ancestorIds.has( Number( taxonId ) ) );

    return {
      leafTaxonIds,
      numTotalTaxaLocal: leafTaxonIds.length,
    };
  }, [currentUser, realm] );

  const localObservedSpeciesCount = useMemo( () => {
    if ( currentUser || activeTab !== TAXA_TAB || !leafTaxonIds.length ) {
      return [];
    }

    const localObs = realm.objects<RealmObservation>( "Observation" )
      .filtered( "taxon.id IN $0", leafTaxonIds );

    // One pass over the observations, not one pass per taxon. This used to
    // re-scan the whole collection for every leaf taxon, and each scan reads
    // every object's taxon across the Realm boundary, so the cost was
    // observations × taxa: a library with 1,400 observations and 500 leaf taxa
    // meant 700,000 property reads in one synchronous go.
    const countsByTaxonId = new Map<number, {
      count: number;
      taxon: RealmObservation["taxon"];
      first_observed_on: string | null;
    }>( );
    localObs.forEach( o => {
      const id = o.taxon?.id;
      if ( id === undefined || id === null ) return;
      const existing = countsByTaxonId.get( id );
      if ( existing ) {
        existing.count += 1;
        existing.first_observed_on = earliestObservedOn( [
          o,
          { observed_on_string: existing.first_observed_on },
        ] );
      } else {
        countsByTaxonId.set( id, {
          count: 1,
          taxon: o.taxon,
          first_observed_on: earliestObservedOn( [o] ),
        } );
      }
    } );

    // One entry per leaf taxon, in leafTaxonIds order, dropping any taxon the
    // query returned nothing for.
    return leafTaxonIds
      .map( id => countsByTaxonId.get( id ) )
      .filter( ( entry ): entry is NonNullable<typeof entry> => !!entry );
  }, [currentUser, activeTab, realm, leafTaxonIds] );

  // Count sorts use species_counts. Date sorts use taxa_observed, which can sort by first
  // observed date but is more expensive, so we only call it when that sort is chosen
  const { fetchSpecies, speciesParams } = useMemo( ( ) => {
    const sort = myObsState.speciesSort;
    if ( isSpeciesCountsSort( sort ) ) {
      return {
        fetchSpecies: fetchSpeciesCounts<ApiSpeciesCountDetails>,
        speciesParams: {
          user_id: currentUser?.id,
          ...speciesSortToSpeciesCountsParams( sort ),
        },
      };
    }
    return {
      fetchSpecies: fetchTaxaObserved,
      speciesParams: {
        id: currentUser?.id,
        ...speciesSortToTaxaObservedParams( sort ),
      },
    };
  }, [currentUser?.id, myObsState.speciesSort] );

  const {
    data: remoteObservedTaxaCounts,
    dataUpdatedAt: remoteObservedTaxaCountsUpdatedAt,
    isFetching: isLoadingTaxa,
    isFetchingNextPage: isFetchingTaxa,
    fetchNextPage: fetchMoreTaxa,
    totalResults: numTotalTaxaRemote,
    refetch: refetchTaxa,
  } = useInfiniteScroll(
    `MyObsSimple-fetchSpecies-${currentUser?.id}-${myObsState.speciesSort}`,
    fetchSpecies,
    {
      ...speciesParams,
      ...( myObsState.searchedTaxon?.id
        ? { taxon_id: myObsState.searchedTaxon.id }
        : {} ),
      fields: {
        taxon: LIMITED_TAXON_FIELDS,
      },
    },
    {
      enabled: !!currentUser,
    },
  );

  const numTotalTaxa = typeof ( numTotalTaxaRemote ) === "number"
    ? numTotalTaxaRemote
    : numTotalTaxaLocal;

  // We want to show the server's totals when signed in, and local counts when signed out.
  let freshObservationsCount: number | undefined;
  if ( !currentUser ) {
    freshObservationsCount = observationIds.length;
  } else if ( typeof totalResultsRemote === "number" ) {
    // A signed-in user with no uploaded obs should still see their local count
    freshObservationsCount = totalResultsRemote || observationIds.length;
  }
  const freshSpeciesCount = hasActiveSearch
    ? undefined
    : numTotalTaxa;

  // When a search is active, we want to show a live, search-informed total for observation and
  // species counts. Otherwise show the fresh totals, falling back to the last stored totals
  // when we don't have fresh ones (e.g. offline or still loading)
  const displayedObservationsCount = hasActiveSearch
    ? searchTotalResults
    : freshObservationsCount ?? numOfUserObservations;

  const displayedSpeciesCount = hasActiveSearch
    ? numTotalTaxa
    : freshSpeciesCount ?? numOfUserSpecies;

  // Pagination for the rendered list follows whichever source is authoritative:
  const isFetchingNextPageForList = isServerAuthoritative
    ? isFetchingNextPageFromQuery
    : isFetchingNextPage;
  // Taxonomic order downloads everything it sorts up front, and a page of the most recent
  // uploads would land all over the list
  let handleEndReached = isServerAuthoritative
    ? fetchNextPageFromQuery
    : fetchNextPage;
  if ( isTaxonomicSort ) handleEndReached = noop;

  useEffect( ( ) => {
    // persist the latest observations count in zustand so a user can see it offline.
    if (
      typeof freshObservationsCount === "number"
      && freshObservationsCount !== numOfUserObservations
    ) {
      zustandStorage.setItem( "numOfUserObservations", freshObservationsCount );
    }
  }, [freshObservationsCount, numOfUserObservations] );

  useEffect( ( ) => {
    // persist the latest species count in zustand so a user can see it offline. Counts can
    // go down (e.g. deleted obs), so store any change, not just increases
    if ( typeof freshSpeciesCount === "number" && freshSpeciesCount !== numOfUserSpecies ) {
      zustandStorage.setItem( "numOfUserSpecies", freshSpeciesCount );
    }
  }, [freshSpeciesCount, numOfUserSpecies] );

  // Share the species list's total with the current user's species count so their profile can
  // show it without fetching it again. Search results are filtered, so they don't count
  const queryClient = useQueryClient( );
  useEffect( ( ) => {
    if (
      currentUserId
      && !hasActiveSearch
      && typeof numTotalTaxaRemote === "number"
      && remoteObservedTaxaCountsUpdatedAt
    ) {
      setCurrentUserSpeciesCount(
        queryClient,
        currentUserId,
        numTotalTaxaRemote,
        remoteObservedTaxaCountsUpdatedAt,
      );
    }
  }, [
    currentUserId,
    hasActiveSearch,
    numTotalTaxaRemote,
    queryClient,
    remoteObservedTaxaCountsUpdatedAt,
  ] );

  // Uploads and deletions can add or remove species, so the shared count needs refreshing
  useEffect( ( ) => {
    if ( uploadStatus === UPLOAD_COMPLETE ) {
      markCurrentUserSpeciesCountStale( queryClient );
    }
  }, [queryClient, uploadStatus] );
  // deletionsCompletedAt keeps its last value, so only react when it changes, not on mount
  const deletionsCompletedAt = useStore( state => state.deletionsCompletedAt );
  const prevDeletionsCompletedAt = useRef( deletionsCompletedAt );
  useEffect( ( ) => {
    if ( deletionsCompletedAt && deletionsCompletedAt !== prevDeletionsCompletedAt.current ) {
      markCurrentUserSpeciesCountStale( queryClient );
    }
    prevDeletionsCompletedAt.current = deletionsCompletedAt;
  }, [deletionsCompletedAt, queryClient] );

  useEffect( () => {
    const newObservationCount = observationIds.length - prevObservationsLength.current;

    if ( newObservationCount > 0 && listRef?.current ) {
      if ( listRef.current.notifyDataFetched ) {
        listRef.current.notifyDataFetched( newObservationCount );
      } else {
        console.warn( "notifyDataFetched method not found on listRef" );
      }
    }

    prevObservationsLength.current = observationIds.length;
  }, [observationIds.length, listRef] );

  const taxa = useMemo( () => {
    const unsortedTaxa = currentUser
      ? remoteObservedTaxaCounts
      : localObservedSpeciesCount;

    // For logged-in users: we get data sorted from the API
    if ( currentUser && isConnected ) {
      return unsortedTaxa || [];
    }

    // For logged-out users: apply client-side sorting to local data
    return sortSpeciesCounts( unsortedTaxa || [], myObsState.speciesSort );
  }, [
    currentUser,
    isConnected,
    remoteObservedTaxaCounts,
    localObservedSpeciesCount,
    myObsState.speciesSort,
  ] );

  const showSpeciesSearchEmptyState = hasActiveSearch
    && isConnected !== false
    && !isLoadingTaxa
    && taxa.length === 0;

  if ( !layout ) { return null; }

  if ( observationIds.length === 0 && !totalResultsRemote ) {
    return showNoResults
      ? (
        <MyObservationsEmptySimple
          currentUser={currentUser}
          isConnected={isConnected}
          justFinishedSignup={justFinishedSignup}
        />
      )
      : (
        <FullScreenActivityIndicator />
      );
  }

  return (
    <MyObservationsSimple
      activeTab={activeTab}
      currentUser={currentUser}
      fetchMoreTaxa={fetchMoreTaxa}
      fetchFromLastObservation={fetchFromLastObservation}
      handleIndividualUploadPress={handleIndividualUploadPress}
      handlePullToRefresh={handlePullToRefresh}
      handleSyncButtonPress={handleSyncButtonPress}
      hasActiveSearch={hasActiveSearch}
      isConnected={isConnected}
      isFetchingNextPage={isFetchingNextPageForList}
      isFetchingTaxa={isFetchingTaxa}
      isLoadingTaxa={isLoadingTaxa}
      justFinishedSignup={justFinishedSignup}
      layout={layout}
      listRef={listRef}
      loggedInWhileInDefaultMode={loggedInWhileInDefaultMode}
      taxaListRef={taxaListRef}
      numTotalObservations={displayedObservationsCount}
      numTotalTaxa={displayedSpeciesCount}
      numUnuploadedObservations={numUnuploadedObservations}
      numObsMissingBasics={numObsMissingBasics}
      numObsMissingLocationOrDate={numObsMissingLocationOrDate}
      numUnuploadedObsNoTaxon={numUnuploadedObsNoTaxon}
      observationIds={observationIds}
      observationsSortOptionId={myObsState.observationsSort}
      onEndReached={handleEndReached}
      onListLayout={restoreScrollOffset}
      onScroll={onScroll}
      openSheet={openSheet}
      refetchTaxa={refetchTaxa}
      setActiveTab={setActiveTab}
      setObservationsSortOptionId={setObservationsSortOptionId}
      setOpenSheet={setOpenSheet}
      setSpeciesSortOptionId={setSpeciesSortOptionId}
      showNoResults={showNoResults}
      showSearchEmptyState={showSearchEmptyState}
      showSearchOfflineNotice={showSearchOfflineNotice}
      showSpeciesSearchEmptyState={showSpeciesSearchEmptyState}
      speciesSortOptionId={myObsState.speciesSort}
      taxa={taxa}
      updateObservationsView={updateObservationsView}
    />
  );
};

export default MyObservationsResults;
