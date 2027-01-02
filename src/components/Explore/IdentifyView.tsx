import { refresh, useNetInfo } from "@react-native-community/netinfo";
import { useNavigation } from "@react-navigation/native";
import { createIdentification } from "api/identifications";
import { markAsReviewed } from "api/observations";
import type { ApiObservation, ApiObservationsSearchParams, ApiTaxon } from "api/types";
import useIdentifyOrder from "components/Explore/hooks/useIdentifyOrder";
import useInfiniteExploreScroll from "components/Explore/hooks/useInfiniteExploreScroll";
import IdentifyTaxon from "components/Explore/IdentifyTaxon";
import type { IdentifyPhotoHandle } from "components/MediaViewer/IdentifyPhoto";
import {
  IdentifyPhoto,
  ZoomBrightnessSliders,
} from "components/MediaViewer/IdentifyPhoto";
import SoundContainer from "components/ObsDetailsSharedComponents/Media/SoundContainer";
import useTopSpeciesSuggestion, {
  rankLevelForTaxon,
} from "components/ObservationsFlashList/hooks/useTopSpeciesSuggestion";
import {
  ActivityIndicator,
  Body2,
  Button,
  INatIcon,
  INatIconButton,
  OfflineNotice,
} from "components/SharedComponents";
import {
  prefetchImageData,
  stopPrefetchingImageData,
} from "components/SharedComponents/CachedImage";
import { Pressable, View } from "components/styledComponents";
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Dimensions, StyleSheet } from "react-native";
import Photo from "realmModels/Photo";
import Taxon from "realmModels/Taxon";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import { cancelSubjectDetectionsAhead } from "sharedHelpers/subjectDetectionQueue";
import { getTunable } from "sharedHelpers/tunableParams";
import { preloadSubjectDetectionForUri } from "sharedHelpers/useSubjectDetectionForUri";
import {
  useAuthenticatedMutate,
  useCurrentUser,
  useTranslation,
} from "sharedHooks";
import useActiveTabPress from "sharedHooks/useActiveTabPress";
import {
  EXPOSURE_STOPS_MAX,
  EXPOSURE_STOPS_MIN,
} from "sharedHooks/useIdentifyPhotoBrightness";
import useIdentifyPhotoControls from "sharedHooks/useIdentifyPhotoControls";
import colors from "styles/tailwindColors";

// Fetch the next page once we're within this many observations of the end.
const PAGINATION_THRESHOLD = 5;

// The most observations the API returns in a page
const MAX_PER_PAGE = 200;

// How many results to load before sorting by subject distance, which is done on device
const SUBJECT_DISTANCE_SORT_LIMIT = 1000;

// How many observations ahead to start downloading photos for. Photos are
// shown at full original resolution, so we start these downloads well before
// the user reaches them to hide the latency.
const PHOTO_PREFETCH_LOOKAHEAD = getTunable( "identifyPhotoPrefetchAhead" );

// How long an observation is looked at before its second photo is downloaded
// ahead. Downloaded at once, 8 of 73 were ever shown (Jan 2).
const SECOND_PHOTO_DELAY_MS = 4000;

const styles = StyleSheet.create( {
  buttonRow: { height: 60 },
} );

// A sound we can actually play: the API type has file_url optional.
interface PlayableSound {
  file_url: string;
  hidden?: boolean;
}

const photosForObs = ( obs?: ApiObservation ): string[] => (
  ( obs?.observation_photos ?? [] )
    .map( op => Photo.displayOriginalPhoto( op?.photo?.url ) )
    .filter( ( url ): url is string => !!url )
);

const soundsForObs = ( obs?: ApiObservation ): PlayableSound[] => (
  ( obs?.observation_sounds ?? [] )
    .map( os => os?.sound )
    .filter( ( sound ): sound is PlayableSound => !!sound?.file_url )
);

// Agreeing with a taxon broader than species adds nothing the observation doesn't already have.
const isSpeciesOrFiner = ( taxon?: ApiTaxon ) => {
  const rankLevel = rankLevelForTaxon( taxon );
  return rankLevel != null && rankLevel <= Taxon.SPECIES_LEVEL;
};

// Scores an observation's first photo ahead of time, if it needs a CV suggestion, so the
// suggestion is ready when the user gets there. Draws nothing: it's a component so that
// the suggestion arriving doesn't draw the screen again.
const ScoreAhead = ( { observation }: { observation?: ApiObservation } ) => {
  useTopSpeciesSuggestion( observation, photosForObs( observation )[0] );
  return null;
};

interface MediaPagerProps {
  index: number;
  count: number;
  goToMedia: ( delta: number ) => void;
}

// Left / right media navigation (below the image). Always rendered, even for a
// single photo, so the layout doesn't shift by media count; the chevrons are
// simply disabled when there's nothing to page to.
// Memoized, as are the sliders and buttons under it: most photos change none of
// them, and they're most of the screen (about 100 of its 144 components).
const MediaPager = memo( ( { index, count, goToMedia }: MediaPagerProps ) => {
  const { t } = useTranslation( );
  return (
    <View className="flex-row items-center justify-center pt-1">
      <INatIconButton
        icon="chevron-left-circle"
        size={30}
        color={colors.inatGreen}
        disabled={index === 0}
        accessibilityLabel={t( "Previous-slide" )}
        onPress={( ) => goToMedia( -1 )}
        testID="IdentifyView.prevPhoto"
      />
      <Body2 className="mx-4">
        {`${Math.min( index + 1, count )}/${count}`}
      </Body2>
      <INatIconButton
        icon="chevron-right-circle"
        size={30}
        color={colors.inatGreen}
        disabled={index >= count - 1}
        accessibilityLabel={t( "Next-slide" )}
        onPress={( ) => goToMedia( 1 )}
        testID="IdentifyView.nextPhoto"
      />
    </View>
  );
} );

interface IdentifyButtonsProps {
  agreeDisabled: boolean;
  reviewDisabled: boolean;
  onAgree: ( ) => void;
  onReview: ( ) => void;
  onNext: ( ) => void;
}

// Agree / Reviewed / Next: three equal buttons
const IdentifyButtons = memo( ( {
  agreeDisabled, reviewDisabled, onAgree, onReview, onNext,
}: IdentifyButtonsProps ) => {
  const { t } = useTranslation( );
  return (
    <View className="flex-row px-4 gap-2" style={styles.buttonRow}>
      <View className="flex-1">
        <Button
          className="w-full h-full"
          text={t( "Agree" )}
          level="focus"
          disabled={agreeDisabled}
          onPress={onAgree}
          testID="IdentifyView.agree"
        />
      </View>
      <View className="flex-1">
        <Button
          className="w-full h-full"
          text={t( "Reviewed" )}
          disabled={reviewDisabled}
          onPress={onReview}
          testID="IdentifyView.review"
        />
      </View>
      <View className="flex-1">
        <Button
          className="w-full h-full"
          text={t( "Next" )}
          onPress={onNext}
          testID="IdentifyView.next"
        />
      </View>
    </View>
  );
} );

interface Props {
  canFetch?: boolean;
  queryParams: ApiObservationsSearchParams;
  handleUpdateCount: ( view: string, count: number | null ) => void;
  sortBy: OBSERVATIONS_SORT;
  subjectDistances: Map<string, number>;
}

const IdentifyView = ( {
  canFetch,
  queryParams,
  handleUpdateCount,
  sortBy,
  subjectDistances,
}: Props ) => {
  const { t } = useTranslation( );
  const navigation = useNavigation( );
  const currentUser = useCurrentUser( );
  const windowWidth = Dimensions.get( "window" ).width;
  const photoRef = useRef<IdentifyPhotoHandle | null>( null );
  const { isConnected } = useNetInfo( );

  const bySubjectDistance = sortBy === OBSERVATIONS_SORT.SUBJECT_DISTANCE_NEAREST;
  // Bigger pages for subject distance, which loads many results up front, and for most faved,
  // which is paged by number: observations reviewed here can drop out of the search, and each
  // page asked for after that skips as many
  const usesBigPages = bySubjectDistance || sortBy === OBSERVATIONS_SORT.MOST_FAVED;
  const params = useMemo( ( ) => ( usesBigPages
    ? { ...queryParams, per_page: MAX_PER_PAGE }
    : queryParams ), [usesBigPages, queryParams] );
  const [reloadCount, setReloadCount] = useState( 0 );

  const {
    observations: loadedObservations,
    totalResults,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    status,
  } = useInfiniteExploreScroll( {
    params,
    enabled: !!canFetch,
    // Observations to identify go stale quickly, as other people identify
    // them, so cached ones are never shown
    noCache: true,
    reloadCount,
  } );

  // Pressing the Explore tab again starts over with the latest observations.
  // Offline that would only lose the ones already loaded, and the first page
  // is already on its way while the search is pending.
  const reload = useCallback( ( ) => {
    if ( isConnected === false || status === "pending" ) return;
    setReloadCount( count => count + 1 );
  }, [isConnected, status] );
  useActiveTabPress( reload );

  // Wait for enough results that the nearest subjects can come first. Not for faves,
  // which are found by scanning others' observations and could take far too long to add up.
  const holding = bySubjectDistance
    && hasNextPage
    && queryParams.faved_by == null
    && loadedObservations.length < SUBJECT_DISTANCE_SORT_LIMIT;
  const queryKey = JSON.stringify( [queryParams, reloadCount] );
  const observations = useIdentifyOrder( {
    holding,
    loaded: loadedObservations,
    searchKey: queryKey,
    subjectDistances: bySubjectDistance
      ? subjectDistances
      : null,
  } );

  const [currentIndex, setCurrentIndex] = useState( 0 );
  const [selectedMediaIndex, setSelectedMediaIndex] = useState( 0 );

  useEffect( ( ) => {
    handleUpdateCount( "identify", totalResults );
  }, [handleUpdateCount, totalResults] );

  // Reset to the first observation whenever the filter (and thus the query)
  // changes or the search is reloaded. queryParams is a fresh object each
  // parent render, so key the reset on its serialized content rather than its
  // identity.
  useEffect( ( ) => {
    setCurrentIndex( 0 );
  }, [queryKey] );

  const observation = observations[currentIndex];
  const observationUuid = observation?.uuid;
  const photoUrls = useMemo(
    ( ) => photosForObs( observation ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [observationUuid],
  );
  const sounds = useMemo(
    ( ) => soundsForObs( observation ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [observationUuid],
  );
  // Photos are what this view is built around, but an observation can have only
  // sounds, or no evidence at all. When there are no photos we page through the
  // sounds instead, so the counter and the chevrons stay meaningful.
  const mediaCount = photoUrls.length > 0
    ? photoUrls.length
    : sounds.length;
  const currentPhotoUrl = photoUrls[selectedMediaIndex];
  const currentSound = photoUrls.length === 0
    ? sounds[selectedMediaIndex]
    : undefined;
  const {
    brightnessStops,
    liveStops,
    liveBrightness,
    handleBrightnessComplete,
    handleScaleChange,
    handleZoomChange,
    liveZoomScale,
  } = useIdentifyPhotoControls( {
    brightnessKey: currentPhotoUrl,
    applyZoom: scale => photoRef.current?.applyZoom( scale ),
  } );

  // Reset to the first photo (or sound) whenever the observation changes.
  useEffect( ( ) => {
    setSelectedMediaIndex( 0 );
  }, [observationUuid] );

  // Warm the image cache and subject detection for the current observation's
  // next photo and the first photo of upcoming observations, so advancing or
  // paging shows them with no download/detection delay. Both queues work in
  // the order asked, so what was warmed last time and is now out of the window
  // is dropped first. Not all of this observation's photos: most are never
  // looked at (42 of the 53 downloaded ahead, Jan 1). The next one waits until
  // the user has stayed a while or paged through the photos.
  const warmedUrls = useRef<string[]>( [] );
  const stayedOnUuid = useRef<string | undefined>( undefined );
  useEffect( ( ) => {
    const upcoming = observations
      .slice( currentIndex + 1, currentIndex + 1 + PHOTO_PREFETCH_LOOKAHEAD )
      .map( obs => photosForObs( obs )[0] )
      .filter( ( url ): url is string => !!url );
    const nextPhotos = photoUrls.slice( selectedMediaIndex + 1, selectedMediaIndex + 2 );
    if ( selectedMediaIndex > 0 ) stayedOnUuid.current = observationUuid;
    const stayed = stayedOnUuid.current === observationUuid;
    // The photo on screen downloads itself, but is still wanted
    const urls = [
      ...photoUrls.slice( selectedMediaIndex, selectedMediaIndex + 1 ),
      ...( stayed
        ? nextPhotos
        : [] ),
      ...upcoming,
    ];
    const wanted = new Set( urls );
    const stale = warmedUrls.current.filter( url => !wanted.has( url ) );
    warmedUrls.current = urls;
    // Swiping past observations left their photos queued ahead of the ones
    // coming up, so the queues fell further behind the faster the user went
    stopPrefetchingImageData( stale );
    // A preload's queue key is its URL
    cancelSubjectDetectionsAhead( stale );
    // Into Nuke's disk cache, which FasterImageView reads, and not decoded:
    // decoding every upcoming original into memory kept the image cache at its
    // ~500 MB limit and was part of the Nov 26 out-of-memory kill. (Not
    // Image.prefetch either, which fills an image cache that view never reads.)
    // Counted apart (perf_net), because half of what was downloaded here was
    // never shown, without saying which half (Dec 31 - Jan 1).
    if ( stayed ) prefetchImageData( nextPhotos, "identifyCurrent" );
    prefetchImageData( upcoming, "identifyNext" );
    urls.forEach( preloadSubjectDetectionForUri );
    if ( stayed || nextPhotos.length === 0 ) return ( ) => undefined;
    const timer = setTimeout( ( ) => {
      stayedOnUuid.current = observationUuid;
      warmedUrls.current = [...urls, ...nextPhotos];
      prefetchImageData( nextPhotos, "identifyCurrent" );
      nextPhotos.forEach( preloadSubjectDetectionForUri );
    }, SECOND_PHOTO_DELAY_MS );
    return ( ) => clearTimeout( timer );
    // observations' array identity changes every render; key off stable signals
    // so we don't re-prefetch on every re-render (e.g. during a pinch).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [observationUuid, currentIndex, observations.length, selectedMediaIndex] );

  // Nothing warmed here is wanted once the view is gone
  useEffect( ( ) => ( ) => {
    stopPrefetchingImageData( warmedUrls.current );
    cancelSubjectDetectionsAhead( warmedUrls.current );
  }, [] );

  const goToNext = useCallback( ( ) => {
    setCurrentIndex( prev => prev + 1 );
    // Together with the observation, so that this media index is never tried on
    // the next one's photos
    setSelectedMediaIndex( 0 );
  }, [] );

  // Load the next page as the end of what's loaded gets close, or once it's
  // been passed. Only when nothing is loading already: asking React Query for
  // the next page while it's loading one cancels that request and starts it
  // again, so tapping Next faster than a page arrives never let one finish and
  // ran into the end of the list as "No results found". A page that failed is
  // tried again once the search recovers (status goes back to success).
  const nearEnd = observations.length > 0
    && currentIndex >= observations.length - PAGINATION_THRESHOLD;
  useEffect( ( ) => {
    if ( !nearEnd && !holding ) return;
    if ( !hasNextPage || isFetchingNextPage || status !== "success" ) return;
    fetchNextPage( );
  }, [nearEnd, holding, hasNextPage, isFetchingNextPage, status, fetchNextPage] );

  const goToMedia = useCallback( ( delta: number ) => {
    setSelectedMediaIndex( prev => Math.min(
      mediaCount - 1,
      Math.max( 0, prev + delta ),
    ) );
  }, [mediaCount] );

  const openObsDetails = useCallback( ( ) => {
    if ( !observationUuid ) return;
    navigation.navigate( {
      key: `Obs-ExploreIdentify-${observationUuid}`,
      name: "ObsDetails",
      params: { uuid: observationUuid, preloadedObservation: observation },
    } as never );
  }, [navigation, observation, observationUuid] );

  // If the community taxon is genus or broader, suggest the most likely
  // species-level CV taxon descended from it instead of the coarser community
  // taxon. Score the currently displayed photo through the same pipeline as
  // the Suggest ID screen so the suggestion matches it.
  const topSpeciesSuggestion = useTopSpeciesSuggestion( observation, currentPhotoUrl );
  const taxon: ApiTaxon | undefined = topSpeciesSuggestion || observation?.taxon;

  const photoLoadedRef = useRef<( ( ) => void ) | null>( null );
  const handlePhotoLoad = useCallback( ( ) => photoLoadedRef.current?.( ), [] );

  const openTaxonDetails = useCallback( ( ) => {
    const id = taxon?.id;
    if ( !id ) return;
    navigation.navigate( "TaxonDetails" as never, { id } as never );
  }, [navigation, taxon?.id] );

  const agreeMutate = useAuthenticatedMutate( createIdentification );
  const reviewMutate = useAuthenticatedMutate( markAsReviewed );

  // Read when a button is pressed, so that the buttons aren't drawn again for
  // each observation
  const shownRef = useRef( { observationUuid, taxonId: taxon?.id } );
  shownRef.current = { observationUuid, taxonId: taxon?.id };
  const handleAgree = useCallback( ( ) => {
    const { observationUuid: uuid, taxonId } = shownRef.current;
    if ( !uuid || !taxonId ) return;
    agreeMutate( { identification: { observation_id: uuid, taxon_id: taxonId } } );
    goToNext( );
  }, [agreeMutate, goToNext] );
  const handleReview = useCallback( ( ) => {
    const { observationUuid: uuid } = shownRef.current;
    if ( !uuid ) return;
    reviewMutate( { uuid } );
    goToNext( );
  }, [reviewMutate, goToNext] );
  const saveCrop = useCallback( ( ) => { photoRef.current?.saveCrop( ); }, [] );

  if ( !observation && isConnected === false ) {
    // Nothing can load until back online, and cached results aren't shown here
    return (
      <View className="flex-1 justify-center">
        <OfflineNotice onPress={( ) => { refresh( ); }} />
      </View>
    );
  }

  if ( !observation ) {
    // Only say there's nothing once the search has actually come back with
    // nothing more. Until then it's waiting: on the location or excluded
    // species before it can search at all (canFetch false, when the query is
    // disabled and so not "loading" either), on the first page, or on the next
    // page after Next went past the ones loaded.
    const exhausted = canFetch && status === "success" && !hasNextPage && !isFetchingNextPage;
    if ( exhausted || status === "error" ) {
      return (
        <View className="flex-1 items-center justify-center p-4">
          <Body2 className="text-center">
            {exhausted
              ? t( "No-results-found" )
              // Tried again in the background (useInfiniteExploreScroll)
              : t( "Something-went-wrong" )}
          </Body2>
        </View>
      );
    }
    return (
      <View className="flex-1 items-center justify-center">
        <ActivityIndicator size={40} testID="IdentifyView.loading" />
        {holding && typeof totalResults === "number" && (
          <Body2 className="mt-4">
            {t( "Loading-observations-to-sort-loaded-of-total", {
              loaded: loadedObservations.length,
              total: Math.min( totalResults, SUBJECT_DISTANCE_SORT_LIMIT ),
            } )}
          </Body2>
        )}
      </View>
    );
  }

  const isOwnObs = observation.user?.id != null && observation.user.id === currentUser?.id;
  const agreeDisabled = !currentUser || !taxon?.id || isOwnObs || !isSpeciesOrFiner( taxon );

  // What fills the square media pane: the photo if there is one, otherwise the
  // sound, otherwise a "no evidence" marker. Sounds and the marker get a dark
  // background, matching how ObsDetails presents them (and SoundContainer's
  // controls are white).
  const renderMedia = ( ) => {
    if ( currentPhotoUrl ) {
      return (
        <IdentifyPhoto
          // Remount per photo so each frames to its own subject.
          key={currentPhotoUrl}
          ref={photoRef}
          uri={currentPhotoUrl}
          size={windowWidth}
          brightness={liveBrightness}
          onSingleTap={openObsDetails}
          onScaleChange={handleScaleChange}
          onLoad={handlePhotoLoad}
          // Don't leave the taxon hidden forever if the photo never arrives.
          onError={handlePhotoLoad}
        />
      );
    }
    if ( currentSound ) {
      return (
        <View className="flex-1 bg-black justify-center">
          <SoundContainer
            key={currentSound.file_url}
            sizeClass="w-full"
            sound={currentSound}
            observation={observation}
            isVisible
          />
        </View>
      );
    }
    return (
      <Pressable
        className="flex-1 bg-black items-center justify-center"
        accessibilityRole="button"
        accessibilityLabel={t( "Observation-has-no-photos-and-no-sounds" )}
        // Same as tapping a photo: there's nothing to look at here, so let the
        // full observation be the way to judge it.
        onPress={openObsDetails}
        testID="IdentifyView.noEvidence"
      >
        <INatIcon name="noevidence" size={96} color={colors.white} />
      </Pressable>
    );
  };

  return (
    <View className="flex-1">
      <ScoreAhead observation={observations[currentIndex + 1]} />

      {/* Square, zoomable/pannable image with subject detection. Nothing is
          drawn over the image; tapping it opens the full observation. */}
      <View
        // We need these dynamic dimensions to keep the image square
        // eslint-disable-next-line react-native/no-inline-styles
        style={{ width: windowWidth, height: windowWidth }}
        // No background of its own: any letterboxing around a non-square photo
        // then shows the screen background, so the padding and the rest of the
        // screen are the same color.
        className="overflow-hidden"
      >
        {renderMedia( )}
      </View>

      <MediaPager index={selectedMediaIndex} count={mediaCount} goToMedia={goToMedia} />

      {/* Zoom + brightness sliders (below the image, not covering it). Kept in
          the layout but inert when there's no photo to zoom or brighten, so the
          buttons below don't jump around between observations. */}
      <ZoomBrightnessSliders
        disabled={!currentPhotoUrl}
        liveZoomScale={liveZoomScale}
        brightnessStops={brightnessStops}
        exposureStopsMin={EXPOSURE_STOPS_MIN}
        exposureStopsMax={EXPOSURE_STOPS_MAX}
        onZoomChange={handleZoomChange}
        onZoomComplete={saveCrop}
        brightnessLiveStops={liveStops}
        onBrightnessComplete={handleBrightnessComplete}
        zoomAccessibilityLabel={t( "Adjust-zoom" )}
        brightnessAccessibilityLabel={t( "Adjust-brightness" )}
      />

      <IdentifyButtons
        agreeDisabled={agreeDisabled}
        reviewDisabled={!currentUser}
        onAgree={handleAgree}
        onReview={handleReview}
        onNext={goToNext}
      />

      <IdentifyTaxon
        // Hidden again for each new photo
        key={currentPhotoUrl}
        taxon={taxon}
        fromCV={!!topSpeciesSuggestion}
        hasPhoto={!!currentPhotoUrl}
        photoLoadedRef={photoLoadedRef}
        onPress={openTaxonDetails}
      />
    </View>
  );
};

export default IdentifyView;
