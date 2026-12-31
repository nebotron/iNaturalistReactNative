/* eslint-disable react/no-unused-prop-types */
import { useNavigation } from "@react-navigation/native";
import type { FlashListRef, ViewToken } from "@shopify/flash-list";
import {
  ActivityIndicator,
  Body3,
  CustomFlashList,
  CustomRefreshControl,
  InfiniteScrollLoadingWheel,
} from "components/SharedComponents";
import { prefetchImageData } from "components/SharedComponents/CachedImage";
import { View } from "components/styledComponents";
import { RealmContext } from "providers/contexts";
import type { ComponentProps } from "react";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, StyleProp, ViewStyle,
} from "react-native";
import { Animated, PixelRatio, useWindowDimensions } from "react-native";
import RealmObservation from "realmModels/Observation";
import Photo from "realmModels/Photo";
import type {
  RealmObservation as RealmObservationType,
  RealmPhoto,
} from "realmModels/types";
import photoUriForPixelSize from "sharedHelpers/photoUriForPixelSize";
import {
  useCurrentUser,
  useFeatureFlag,
  useGridLayout,
  useLayoutPrefs,
  useListItemObservation,
  useNavigateToObsEdit,
  useTranslation,
} from "sharedHooks";
import { FeatureFlag } from "stores/createFeatureFlagSlice";
import useStore from "stores/useStore";

import ObsPressable from "./ObsPressable";
import { photoFromObservation } from "./util";

const { useRealm } = RealmContext;

const AnimatedFlashList = Animated.createAnimatedComponent( CustomFlashList );

// Tunable: scales how far ahead of the scroll the grid both mounts cells and
// prefetches photos. Raise it to trade memory and data for fewer blank tiles
// on fast flings; lower it to save them. 1 is the original 1.5 / 4 screens.
const GRID_LOOKAHEAD_SCALE = 2;
// How far past the viewport grid cells are mounted, in screen heights, so
// their photos have downloaded and decoded at tile size before they scroll in
const GRID_DRAW_SCREENS = 1.5 * GRID_LOOKAHEAD_SCALE;
// How far past the viewport photo data is prefetched into the disk cache, in
// screen heights, so the mounted-ahead cells above find it already there
const GRID_PREFETCH_SCREENS = 4 * GRID_LOOKAHEAD_SCALE;
// The list layout's rows vary in height, so it prefetches a fixed count
const LIST_PREFETCH_ITEMS = 5;

// unlike the other FlashList Component props, Separator does _not_ accept an Element
const ItemSeparator = () => <View className="border-b border-lightGray" />;

interface ListItem {
  uuid: string;
  empty?: boolean;
  user?: { id?: number };
}

type UploadAwareObsPressableProps = Omit<
  ComponentProps<typeof ObsPressable>,
  "observation" | "onItemPress" | "onUploadButtonPress" | "queued" | "unsynced" | "uploadProgress"
> & {
  item: ListItem;
  onItemPress: ( item: ListItem, obsNeedsSync: boolean ) => void;
  onUploadButtonPress: ( uuid: string ) => void;
};

// A cell that reads its own upload state with narrow selectors, the way
// MyObservations/SmallGridObsItemContainer does. Reading the whole upload queue
// and progress list in the list's renderItem re-rendered every visible cell on
// every upload progress tick, and My Observations stays mounted under the bulk
// ID flow, where each species picked starts an upload: those renders (ObsPressable
// in the Suggestions screen's CPU profiles) held up the next tap.
const UploadAwareObsPressable = ( {
  item,
  onItemPress,
  onUploadButtonPress,
  ...props
}: UploadAwareObsPressableProps ) => {
  const realm = useRealm( );
  const { uuid } = item;
  const queued = useStore( state => state.uploadQueue.includes( uuid ) );
  const activeProgress = useStore(
    state => state.totalUploadProgress.find( o => o.uuid === uuid )?.totalProgress,
  );
  // Explore's tiles are API copies: only the user's own can be in Realm waiting to upload
  const { apiObservation, currentUser } = props;
  const isOthersObservation = !!apiObservation
    && !( currentUser?.login && apiObservation.user?.login === currentUser.login );
  // Not read by uuid alone: the React Compiler caches this check until what's passed to it
  // changes, so the upload arrow stayed on after the upload. This is a new object each time the
  // observation changes.
  const observation = useListItemObservation( isOthersObservation
    ? null
    : uuid );
  const obsNeedsSync = !!observation
    && RealmObservation.isUnsyncedObservation( realm, observation );
  const uploadProgress = obsNeedsSync
    ? activeProgress || 0
    : activeProgress;

  return (
    <ObsPressable
      // eslint-disable-next-line react/jsx-props-no-spreading
      {...props}
      observation={observation}
      uuid={uuid}
      onItemPress={( ) => onItemPress( item, obsNeedsSync )}
      onUploadButtonPress={( ) => onUploadButtonPress( uuid )}
      queued={queued}
      unsynced={obsNeedsSync}
      uploadProgress={uploadProgress}
    />
  );
};

interface Props {
  contentContainerStyle?: StyleProp<ViewStyle>;
  data: ( { uuid: string } )[];
  dataCanBeFetched?: boolean;
  fetchFromLastObservation?: ( observationId?: number ) => void;
  explore: boolean;
  handlePullToRefresh: () => void;
  handleIndividualUploadPress: ( observationUuid: string ) => void;
  hideLoadingWheel?: boolean;
  hideMetadata?: boolean;
  hideObsUploadStatus?: boolean;
  hideObsStatus?: boolean;
  isSimpleObsStatus?: boolean;
  hideRGLabel?: boolean;
  isConnected: boolean;
  layout: "list" | "grid";
  obsListKey: string;
  onEndReached: () => void;
  onLayout?: ( event: LayoutChangeEvent ) => void;
  onScroll?: ( event: NativeSyntheticEvent<NativeScrollEvent> ) => void;
  // this ref is being forwarded to the underlying CustomFlashList and used as an imperative handle
  // so the parent can control behavior like scrolling
  // TODO: type data / observations
  ref?: React.Ref<FlashListRef<( { uuid: string} )>>;
  listHeaderContent?: React.ReactElement | null;
  // See CustomFlashList
  scrollRestoreKey?: string;
  showNoResults?: boolean;
  fullWidthGrid?: boolean;
  selectable?: boolean;
  testID: string;
}

const ObservationsFlashList = ( {
  contentContainerStyle: contentContainerStyleProp = {},
  data,
  dataCanBeFetched,
  explore,
  fetchFromLastObservation,
  handlePullToRefresh,
  handleIndividualUploadPress,
  hideLoadingWheel,
  hideMetadata,
  hideObsUploadStatus,
  hideObsStatus,
  isSimpleObsStatus,
  hideRGLabel,
  isConnected,
  layout,
  obsListKey = "unknown",
  onEndReached,
  onLayout,
  onScroll,
  ref,
  listHeaderContent,
  scrollRestoreKey,
  showNoResults,
  fullWidthGrid = false,
  selectable = false,
  testID,
}: Props ) => {
  const {
    isDefaultMode,
  } = useLayoutPrefs( );
  const realm = useRealm( );
  const currentUser = useCurrentUser( );
  const navigation = useNavigation( );
  const navigateToObsEdit = useNavigateToObsEdit( );
  const matchV2Enabled = useFeatureFlag( FeatureFlag.MatchV2Enabled );
  const [refreshing, setRefreshing] = useState( false );

  const onRefresh = async ( ) => {
    setRefreshing( true );
    await handlePullToRefresh( );
    setRefreshing( false );
  };

  const {
    flashListStyle,
    gridItemStyle,
    numColumns,
    squareCorners,
  } = useGridLayout(
    layout === "list"
      ? "list"
      : undefined,
    fullWidthGrid
      ? "fullWidth"
      : "default",
  );
  const { t } = useTranslation( );
  const { height: windowHeight } = useWindowDimensions( );

  const isGrid = layout === "grid";
  const rowHeight = isGrid && typeof gridItemStyle?.height === "number"
    ? gridItemStyle.height + 2 * ( Number( gridItemStyle.margin ) || 0 )
    : null;
  const drawDistance = rowHeight
    ? Math.round( windowHeight * GRID_DRAW_SCREENS )
    : undefined;
  const prefetchItemsAhead = rowHeight
    ? Math.ceil( ( windowHeight * GRID_PREFETCH_SCREENS ) / rowHeight ) * numColumns
    : LIST_PREFETCH_ITEMS;

  const onItemPress = useCallback( ( item: ListItem, obsNeedsSync: boolean ) => {
    const { uuid } = item;
    const realmObservation = realm.objectForPrimaryKey<RealmObservationType>(
      "Observation",
      uuid,
    );
    // Advanced mode: anything with unsynced changes opens in ObsEdit
    const opensInObsEditInAdvancedMode = obsNeedsSync && !isDefaultMode;
    // MOB-2041: with Match V2, Match is only for drafts, so in either mode anything with
    // unsynced changes, we'll open in ObsEdit instead of SavedMatch or ObsDetails
    const opensInObsEditWithMatchV2 = matchV2Enabled && obsNeedsSync;
    if (
      realmObservation
      && ( opensInObsEditInAdvancedMode || opensInObsEditWithMatchV2 )
    ) {
      navigateToObsEdit( realmObservation );
    } else {
      // Uniquely identify the list this observation appears in so we can ensure
      // ObsDetails doesn't get pushed onto the stack twice after multiple taps
      navigation.navigate( {
        key: `Obs-${obsListKey}-${uuid}`,
        name: "ObsDetails",
        // Pass explore observation so ObsDetails can render immediately
        // while the full remote fetch completes in the background
        params: {
          uuid,
          preloadedObservation: obsNeedsSync
            ? undefined
            : item,
        },
      } );
    }
  }, [
    isDefaultMode,
    matchV2Enabled,
    navigateToObsEdit,
    navigation,
    obsListKey,
    realm,
  ] );

  const renderItem = useCallback( ( {
    item,
  }: { item: ListItem } ) => {
    // Empty box
    if ( item.empty ) {
      return (
        <View
          className={fullWidthGrid
            ? "border-dotted border-4 border-lightGray"
            : "rounded-[15px] border-dotted border-4 border-lightGray"}
          style={gridItemStyle}
        />
      );
    }
    const { uuid } = item;

    // Add a unique key to ensure component recreation
    // so images don't get recycled and show on the wrong taxon
    const itemKey = `uuid-${uuid}`;

    return (
      <UploadAwareObsPressable
        currentUser={currentUser}
        explore={explore}
        gridItemStyle={gridItemStyle}
        hideMetadata={hideMetadata}
        hideObsUploadStatus={hideObsUploadStatus}
        hideObsStatus={hideObsStatus}
        isSimpleObsStatus={isSimpleObsStatus}
        hideRGLabel={hideRGLabel}
        layout={layout}
        apiObservation={explore
          ? item
          : undefined}
        item={item}
        uuid={uuid}
        key={itemKey}
        onItemPress={onItemPress}
        onUploadButtonPress={handleIndividualUploadPress}
        squareCorners={squareCorners}
        // Explore shows other people's observations too; only the user's own can be selected
        selectable={selectable && ( !explore || (
          !!currentUser && item.user?.id === currentUser.id
        ) )}
      />
    );
  }, [
    currentUser,
    explore,
    gridItemStyle,
    handleIndividualUploadPress,
    hideMetadata,
    hideObsUploadStatus,
    hideObsStatus,
    isSimpleObsStatus,
    hideRGLabel,
    layout,
    onItemPress,
    squareCorners,
    fullWidthGrid,
    selectable,
  ] );

  const itemSeparatorComponent = useMemo( ( ) => {
    if ( layout === "grid" ) {
      return null;
    }
    return ItemSeparator;
  }, [layout] );

  const footerContent = useMemo( ( ) => (
    <InfiniteScrollLoadingWheel
      explore={explore}
      hideLoadingWheel={hideLoadingWheel}
      isConnected={isConnected}
      layout={layout}
    />
  ), [
    explore,
    hideLoadingWheel,
    isConnected,
    layout,
  ] );

  const isEmpty = data.length === 0;

  const contentContainerStyle = useMemo( ( ) => {
    // flexGrow so the content container fills the available height when
    // there's no data -- otherwise it shrinks to fit only the empty state,
    // and the centering below has no room to center within.
    // Grid's extra padding (item gutters, tab bar clearance) only matters
    // when there are grid items to space out -- skip it while empty so the
    // empty state doesn't need to compensate for padding it doesn't need.
    if ( layout === "list" || isEmpty ) {
      return { flexGrow: 1, ...contentContainerStyleProp };
    }
    return {
      flexGrow: 1,
      ...flashListStyle,
      ...contentContainerStyleProp,
    };
  }, [
    contentContainerStyleProp,
    flashListStyle,
    isEmpty,
    layout,
  ] );

  const emptyContent = useMemo( ( ) => (
    <View className="flex-1 items-center justify-center">
      {showNoResults
        ? (
          <Body3 className="text-center px-10">
            {t( "No-results-found-try-different-search" )}
          </Body3>
        )
        : (
          <ActivityIndicator size={50} testID="ObservationsFlashList.loading" />
        )}
    </View>
  ), [
    showNoResults,
    t,
  ] );

  // only used id as a fallback key because after upload
  // react thinks we've rendered a second item w/ a duplicate key
  const keyExtractor = item => item.uuid || item.id;

  const onMomentumScrollEnd = useCallback( ( ) => {
    if ( dataCanBeFetched ) {
      onEndReached( );
    }
  }, [dataCanBeFetched, onEndReached] );

  // Use a ref so the stable callback below always sees the current data
  const dataRef = useRef<unknown[]>( data );
  useEffect( ( ) => {
    dataRef.current = data;
  }, [data] );

  // The URL each layout's tile draws its photo from (before ObsImage picks a
  // size for the tile), so a prefetch fills the cache entry the tile reads:
  // ObsGridItem uses large, ObsListItem small.
  const tilePhotoUri = useCallback( ( photo: RealmPhoto ) => ( layout === "grid"
    ? Photo.displayLocalOrRemoteLargePhoto( photo )
    : Photo.displayLocalOrRemoteSmallPhoto( photo ) ), [layout] );

  // Photos this list has already asked to prefetch. The look-ahead window moves
  // an item or two at a time, and asking for all of it again each time made
  // 18,738 requests in 24 minutes of scrolling. Cleared when the connection
  // changes, since ones asked for offline failed.
  const prefetchedUrlsRef = useRef( new Set<string>( ) );
  useEffect( ( ) => {
    prefetchedUrlsRef.current.clear( );
  }, [isConnected] );

  const handleViewableItemsChanged = useCallback(
    ( { viewableItems }: { viewableItems: ViewToken<unknown>[] } ) => {
      const maxVisibleIndex = viewableItems.reduce(
        ( max, token ) => Math.max( max, token.index ?? -1 ),
        -1,
      );
      if ( maxVisibleIndex < 0 ) return;

      const currentData = dataRef.current;

      // The first photo of each upcoming item only. Every carousel photo of the
      // items on screen too queued 434 photos in 10 s while scrolling the list
      // on Nov 29, and memory climbed 2.5 GB in 30 s to an out-of-memory kill.
      const nextItemUrls: string[] = [];
      for (
        let i = maxVisibleIndex + 1;
        i <= maxVisibleIndex + prefetchItemsAhead && i < currentData.length;
        i += 1
      ) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const obs = currentData[i] as any;
        if ( !obs?.empty ) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const photo = photoFromObservation( obs );
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const url = tilePhotoUri( photo as any );
          if ( url ) nextItemUrls.push( url );
        }
      }

      // The sizes the grid tiles draw, so the prefetch fills the cache they read
      const tilePx = layout !== "list" && typeof gridItemStyle?.width === "number"
        ? Math.ceil( gridItemStyle.width * PixelRatio.get( ) )
        : null;
      // Local files are already on disk
      const newUrls = nextItemUrls
        .filter( url => /^https?:\/\//i.test( url ) )
        .map( url => ( tilePx
          ? photoUriForPixelSize( url, tilePx )
          : url ) )
        .filter( url => !prefetchedUrlsRef.current.has( url ) );
      if ( newUrls.length > 0 ) {
        newUrls.forEach( url => prefetchedUrlsRef.current.add( url ) );
        prefetchImageData( newUrls, "grid" );
      }
    },
    [gridItemStyle, layout, prefetchItemsAhead, tilePhotoUri],
  );

  const handleEndReached = useCallback( ( ) => {
    if ( !dataCanBeFetched ) return;

    if ( !explore && fetchFromLastObservation && data.length > 0 ) {
      const lastItem = data[data.length - 1];
      if ( lastItem?.uuid && !lastItem?.empty ) {
        const lastObs = realm.objectForPrimaryKey( "Observation", lastItem.uuid );
        const lastId = lastObs?.id;
        if ( lastId ) {
          fetchFromLastObservation( lastId );
          return;
        }
      }
    }

    onEndReached( );
  }, [dataCanBeFetched, explore, fetchFromLastObservation, data, onEndReached, realm] );

  const refreshControl = (
    <CustomRefreshControl
      accessibilityLabel={t( "Pull-to-refresh-and-sync-observations" )}
      refreshing={refreshing}
      onRefresh={onRefresh}
    />
  );

  return (
    <AnimatedFlashList
      ItemSeparatorComponent={itemSeparatorComponent}
      ListEmptyComponent={emptyContent}
      ListFooterComponent={footerContent}
      ListHeaderComponent={listHeaderContent}
      contentContainerStyle={contentContainerStyle}
      data={data}
      drawDistance={drawDistance}
      ref={ref}
      key={numColumns}
      keyExtractor={keyExtractor}
      numColumns={numColumns}
      onLayout={onLayout}
      onEndReached={handleEndReached}
      onMomentumScrollEnd={onMomentumScrollEnd}
      onScroll={onScroll}
      onViewableItemsChanged={handleViewableItemsChanged}
      renderItem={renderItem}
      refreshControl={refreshControl}
      scrollRestoreKey={scrollRestoreKey}
      testID={testID}
    />
  );
};

export default ObservationsFlashList;
