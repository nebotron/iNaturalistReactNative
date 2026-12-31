import { prefetch } from "@candlefinance/faster-image";
import { useNavigation, useRoute } from "@react-navigation/native";
import type { IdentifyPhotoHandle } from "components/MediaViewer/IdentifyPhoto";
import {
  IdentifyPhoto,
  ZoomBrightnessSliders,
} from "components/MediaViewer/IdentifyPhoto";
import SoundContainer from "components/ObsDetailsSharedComponents/Media/SoundContainer";
import {
  ActivityIndicator,
  Body1,
  Body2,
  Button,
  Modal,
} from "components/SharedComponents";
import BackButton from "components/SharedComponents/Buttons/BackButton";
import { SharedStackViewWrapper } from "components/SharedComponents/ViewWrapper";
import { Pressable, ScrollView, View } from "components/styledComponents";
import type {
  NoBottomTabStackScreenProps,
  TabStackScreenProps,
} from "navigation/types";
import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Dimensions, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import fetchCoarseUserLocation from "sharedHelpers/fetchCoarseUserLocation";
import {
  addUsedUuid,
  getStats,
  getUsedUuids,
  recordGuess,
} from "sharedHelpers/speciesGameStats";
import { fetchRangePixels, rangesOverlap } from "sharedHelpers/speciesRanges";
import {
  preloadSubjectDetectionForUri,
  resolveSubjectDetectionForUri,
} from "sharedHelpers/useSubjectDetectionForUri";
import { useTranslation } from "sharedHooks";
import {
  EXPOSURE_STOPS_MAX,
  EXPOSURE_STOPS_MIN,
} from "sharedHooks/useIdentifyPhotoBrightness";
import useIdentifyPhotoControls from "sharedHooks/useIdentifyPhotoControls";
import { zustandStorage } from "stores/useStore";

type ObservationType = "egg" | "juvenile" | "adult";
type SexType = "male" | "female";
type MediaType = "photo" | "sound";

// iNaturalist filters annotations by controlled-term / value IDs, not by the
// life_stage/sex string params (which the observations endpoint silently ignores).
// Life Stage controlled term = 1, Sex controlled term = 9.
const LIFE_STAGE_TERM_ID = 1;
const SEX_TERM_ID = 9;
// Value IDs grouped under each life-stage filter option. Larva, Pupa, Nymph and
// Juvenile are grouped together under the single "Juvenile" option.
const LIFE_STAGE_VALUE_IDS: Record<ObservationType, number[]> = {
  egg: [7],
  juvenile: [6, 4, 5, 8],
  adult: [2],
};
const SEX_VALUE_IDS: Record<SexType, number> = {
  female: 10,
  male: 11,
};

const INATURALIST_API = "https://api.inaturalist.org/v1";
const POOL_SIZE = 20;
// Max pages of observations we'll page through per taxon to keep supplying fresh,
// never-before-seen images (POOL_SIZE * MAX_POOL_PAGES photos per taxon).
const MAX_POOL_PAGES = 25;
const LOOKALIKE_RADIUS_KM = 500;
const LOOKALIKE_CACHE_KEY = "speciesGameLookalikes";
const MAX_LOOKALIKE_OBS = 1000;
// Lookalikes in use that the list shows. Rejected ones are all shown.
const MAX_LISTED_LOOKALIKES = 10;
// Most taxa the API returns for one request
const TAXA_PER_REQUEST = 30;
const FETCH_MORE_OBS_COUNT = 400;
const LOOKALIKE_PAGE_SIZE = 200;

interface LookalikeCacheEntry {
  entries: { taxonId: number; count: number; observationUuids: string[] }[];
  topId: number | null;
  obsScanned: number;
}

// A taxon is never a lookalike of the target if it is the target itself or in its
// lineage, e.g. the parent species of a subspecies target, or a descendant of the target.
function isInTargetLineage(
  id: number,
  targetId: number,
  targetAncestorIds: number[],
  ancestorIds?: number[],
): boolean {
  return id === targetId
    || targetAncestorIds.includes( id )
    || !!ancestorIds?.includes( targetId );
}

function computeLookalikesFromObs(
  results: unknown[],
  targetId: number,
  targetAncestorIds: number[],
  seed?: { taxonId: number; count: number; observationUuids: string[] }[],
): {
  topId: number | null;
  entries: { taxonId: number; count: number; observationUuids: string[] }[];
} {
  const counts: Record<number, { count: number; observationUuids: string[] }> = {};
  for ( const s of seed ?? [] ) {
    if ( !isInTargetLineage( s.taxonId, targetId, targetAncestorIds ) ) {
      counts[s.taxonId] = { count: s.count, observationUuids: [...s.observationUuids] };
    }
  }
  for ( const obs of results ) {
    for ( const ident of ( obs as { identifications?: unknown[] } ).identifications ?? [] ) {
      const altId: number | undefined = ( ident as { taxon?: { id?: number } } ).taxon?.id;
      const rankLevel: number | undefined
        = ( ident as { taxon?: { rank_level?: number } } ).taxon?.rank_level;
      const ancestorIds: number[] | undefined
        = ( ident as { taxon?: { ancestor_ids?: number[] } } ).taxon?.ancestor_ids;
      if (
        altId
        && rankLevel === 10
        && !isInTargetLineage( altId, targetId, targetAncestorIds, ancestorIds )
      ) {
        if ( !counts[altId] ) counts[altId] = { count: 0, observationUuids: [] };
        counts[altId].count += 1;
        const { uuid } = ( obs as { uuid?: string } );
        if ( uuid && !counts[altId].observationUuids.includes( uuid ) ) {
          counts[altId].observationUuids.push( uuid );
        }
      }
    }
  }
  const entries = Object.entries( counts )
    .map( ( [id, d] ) => ( {
      taxonId: Number( id ),
      count: d.count,
      observationUuids: d.observationUuids,
    } ) )
    .sort( ( a, b ) => b.count - a.count );
  return {
    topId: entries.length > 0
      ? entries[0].taxonId
      : null,
    entries,
  };
}

// Restricts an observations query to the media the game is played with, so photo games
// only learn lookalikes from photo observations and sound games from sound observations.
function mediaQueryParam( mediaType: MediaType ): string {
  return mediaType === "sound"
    ? "&sounds=true"
    : "&photos=true";
}

function lookalikeCacheKey( taxonId: number, mediaType: MediaType ): string {
  return `${LOOKALIKE_CACHE_KEY}_${mediaType}_${taxonId}`;
}

function getCachedLookalikes(
  taxonId: number,
  mediaType: MediaType,
): LookalikeCacheEntry | null {
  const raw = zustandStorage.getItem( lookalikeCacheKey( taxonId, mediaType ) );
  if ( !raw || typeof raw !== "string" ) return null;
  try {
    return JSON.parse( raw ) as LookalikeCacheEntry;
  } catch {
    return null;
  }
}

interface UserLocation { latitude: number; longitude: number }

// Whether taxonId has any observations within LOOKALIKE_RADIUS_KM of location, or null
// when that can't be determined (no location, or the request failed).
async function isFoundNear(
  taxonId: number,
  location: UserLocation | null,
  mediaType: MediaType,
): Promise<boolean | null> {
  if ( !location ) return null;
  try {
    const res = await fetch(
      `${INATURALIST_API}/observations?taxon_id=${taxonId}${mediaQueryParam( mediaType )}`
        + `&lat=${location.latitude}&lng=${location.longitude}`
        + `&radius=${LOOKALIKE_RADIUS_KM}&per_page=0`,
    );
    if ( !res.ok ) return null;
    const d = await res.json( );
    return ( d.total_results ?? 0 ) > 0;
  } catch {
    return null;
  }
}

function setCachedLookalikes(
  taxonId: number,
  mediaType: MediaType,
  value: LookalikeCacheEntry,
): void {
  zustandStorage.setItem( lookalikeCacheKey( taxonId, mediaType ), JSON.stringify( value ) );
}

const BUTTON_ROW_HEIGHT = 56;
const OBSERVATION_TYPES: { value: ObservationType }[] = [
  { value: "egg" },
  { value: "juvenile" },
  { value: "adult" },
];
const MEDIA_TYPES: { value: MediaType }[] = [
  { value: "photo" },
  { value: "sound" },
];
const SEX_TYPES: { value: SexType }[] = [
  { value: "male" },
  { value: "female" },
];

const gameStyles = StyleSheet.create( {
  buttonRow: { height: BUTTON_ROW_HEIGHT },
  modalScrollView: { flex: 1 },
  filterCheckbox: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 6,
    marginBottom: 8,
  },
  filterCheckboxSelected: { backgroundColor: "#E0F2F1" },
} );

interface TaxonInfo {
  id: number;
  name: string;
  preferredCommonName?: string;
}

// A photo URL or a sound file URL, per the game's media type.
interface PhotoEntry {
  url: string;
  observationUuid: string;
}

// Why a species mistaken for the target isn't used in the game: its range doesn't overlap
// the target's, or it isn't found near the user
type LookalikeRejection = "range" | "distance";

interface LookalikeEntry {
  taxonId: number;
  name: string;
  commonName?: string;
  count: number;
  observationUuids: string[];
  rejection?: LookalikeRejection;
}

interface LookalikeCandidate {
  info: TaxonInfo;
  pool: PhotoEntry[];
  weight: number; // misidentification count
}

type GamePhase = "loading" | "playing" | "revealed";

interface RouteParams {
  taxonId: number;
}

const SpeciesGame = ( ) => {
  const navigation = useNavigation<
    NoBottomTabStackScreenProps<"SpeciesGame">["navigation"] &
    TabStackScreenProps<"SpeciesGame">["navigation"]
  >( );
  const { params } = useRoute( );
  const { taxonId } = params as RouteParams;

  const [phase, setPhase] = useState<GamePhase>( "loading" );
  const [loadError, setLoadError] = useState<string | null>( null );
  const [target, setTarget] = useState<TaxonInfo | null>( null );
  const [lookalike, setLookalike] = useState<TaxonInfo | null>( null );
  const [, setRound] = useState( 1 );
  const [score, setScore] = useState( 0 );
  const [totalGuesses, setTotalGuesses] = useState( 0 );
  const [isTargetShown, setIsTargetShown] = useState( true );
  const [currentPhotoUrl, setCurrentPhotoUrl] = useState<string | null>( null );
  const [imageLoading, setImageLoading] = useState( false );
  const [currentObservationUuid, setCurrentObservationUuid] = useState<string | null>( null );
  // true = guessed target, false = guessed lookalike, "skip" = I don't know, null = not yet guessed
  const [guessedTarget, setGuessedTarget] = useState<boolean | "skip" | null>( null );
  const [showLookalikesModal, setShowLookalikesModal] = useState( false );
  const [lookalikesData, setLookalikesData] = useState<LookalikeEntry[]>( [] );
  const [usedMisidentifications, setUsedMisidentifications] = useState( false );
  // Lookalikes left out because they have no photos or sounds that fit the filters, as
  // noMediaKey gives them
  const [noMediaKeys, setNoMediaKeys] = useState<Set<string>>( new Set( ) );
  const [obsScannedCount, setObsScannedCount] = useState( 0 );
  const [isFetchingMoreObs, setIsFetchingMoreObs] = useState( false );
  const [selectedObsTypes, setSelectedObsTypes] = useState<ObservationType[]>( [] );
  const [selectedSexes, setSelectedSexes] = useState<SexType[]>( [] );
  const [showFilterModal, setShowFilterModal] = useState( false );
  const [mediaType, setMediaType] = useState<MediaType>( "photo" );

  const targetPoolRef = useRef<PhotoEntry[]>( [] );
  const lookalikePoolRef = useRef<PhotoEntry[]>( [] );
  const lookalikeIdRef = useRef<number | null>( null );
  const lookalikeCandidatesRef = useRef<LookalikeCandidate[]>( [] );
  const targetAncestorIdsRef = useRef<number[]>( [] );
  const usedUuidsRef = useRef<Set<string>>( new Set( ) );
  const userLocationRef = useRef<UserLocation | null>( null );
  // Known isFoundNear answers, keyed by media type, location and taxon id.
  const nearbyCacheRef = useRef<Map<string, boolean>>( new Map( ) );
  // Whether each taxon's range overlaps the target's, keyed by both taxon ids. Null if unknown.
  const rangeCacheRef = useRef<Map<string, boolean | null>>( new Map( ) );
  // Next API page already loaded per taxon id, so refills fetch new observations.
  const poolPagesRef = useRef<Record<number, number>>( {} );

  // Load accumulated stats and used UUIDs from previous sessions on mount
  useEffect( ( ) => {
    const savedStats = getStats( taxonId );
    if ( savedStats ) {
      setScore( savedStats.correct );
      setTotalGuesses( savedStats.total );
    }
    usedUuidsRef.current = getUsedUuids( taxonId );
  }, [taxonId] );

  const windowWidth = Dimensions.get( "window" ).width;
  const { bottom: bottomInset } = useSafeAreaInsets( );
  const { t } = useTranslation( );
  const optionLabels: Record<ObservationType | MediaType | SexType, string> = {
    egg: t( "Egg--life-stage" ),
    juvenile: t( "Juvenile--life-stage" ),
    adult: t( "Adult--life-stage" ),
    photo: t( "Photos" ),
    sound: t( "Sounds" ),
    male: t( "Male--sex" ),
    female: t( "Female--sex" ),
  };
  const photoRef = useRef<IdentifyPhotoHandle | null>( null );
  const {
    brightnessStops,
    liveStops,
    liveBrightness,
    handleBrightnessComplete,
    handleScaleChange,
    handleZoomChange,
    liveZoomScale,
  } = useIdentifyPhotoControls( {
    brightnessKey: currentPhotoUrl ?? undefined,
    applyZoom: scale => photoRef.current?.applyZoom( scale ),
  } );

  const taxonLabel = ( taxonInfo: TaxonInfo ) => taxonInfo.preferredCommonName || taxonInfo.name;

  const selectWeightedLookalike = useCallback( ( ): LookalikeCandidate | null => {
    const cs = lookalikeCandidatesRef.current;
    if ( cs.length === 0 ) return null;
    const totalWeight = cs.reduce( ( sum, c ) => sum + c.weight, 0 );
    let roll = Math.random( ) * totalWeight;
    for ( const c of cs ) {
      roll -= c.weight;
      if ( roll <= 0 ) return c;
    }
    return cs[cs.length - 1];
  }, [] );

  const fetchMediaPool = useCallback( async (
    id: number,
    filters?: ObservationType[],
    sexes?: SexType[],
    page = 1,
  ): Promise<PhotoEntry[]> => {
    const url = new URL( `${INATURALIST_API}/observations` );
    url.searchParams.append( "taxon_id", String( id ) );
    url.searchParams.append( "quality_grade", "research" );
    const isSound = mediaType === "sound";
    url.searchParams.append( "photos", String( !isSound ) );
    url.searchParams.append( "sounds", String( isSound ) );
    url.searchParams.append( "per_page", String( POOL_SIZE ) );
    url.searchParams.append( "page", String( page ) );
    url.searchParams.append( "fields", isSound
      ? "uuid,sounds"
      : "uuid,observation_photos" );

    // Annotation filters are ANDed across terms by pairing each term_id with the
    // matching term_value_id (comma-joined value IDs are ORed within a term).
    if ( filters && filters.length > 0 ) {
      const valueIds = filters.flatMap( f => LIFE_STAGE_VALUE_IDS[f] );
      url.searchParams.append( "term_id", String( LIFE_STAGE_TERM_ID ) );
      url.searchParams.append( "term_value_id", valueIds.join( "," ) );
    }
    if ( sexes && sexes.length > 0 ) {
      const valueIds = sexes.map( s => SEX_VALUE_IDS[s] );
      url.searchParams.append( "term_id", String( SEX_TERM_ID ) );
      url.searchParams.append( "term_value_id", valueIds.join( "," ) );
    }

    const res = await fetch( url.toString( ) );
    const data = await res.json( );
    const entries: PhotoEntry[] = [];
    for ( const obs of data.results ?? [] ) {
      if ( isSound ) {
        const soundUrl: string | undefined = ( obs.sounds ?? [] )[0]?.file_url;
        if ( soundUrl && obs.uuid ) entries.push( { url: soundUrl, observationUuid: obs.uuid } );
        // eslint-disable-next-line no-continue
        continue;
      }
      const first = ( obs.observation_photos ?? [] )[0];
      const raw: string | undefined = first?.photo?.url;
      if ( raw && obs.uuid ) {
        entries.push( {
          url: raw.replace( /square\.(jpe?g|png|gif|webp)$/i, "original.$1" ),
          observationUuid: obs.uuid,
        } );
      }
    }
    return entries;
  }, [mediaType] );

  const unusedIn = useCallback(
    ( pool: PhotoEntry[] ) => pool.filter( e => !usedUuidsRef.current.has( e.observationUuid ) ),
    [],
  );

  // Fetches the next page of observations for a taxon and appends any never-before-seen
  // photos to its pool (in place, so shared pool references stay in sync). Returns true
  // when new photos were added.
  const refillPool = useCallback( async (
    id: number,
    pool: PhotoEntry[],
  ): Promise<boolean> => {
    const page = ( poolPagesRef.current[id] ?? 1 ) + 1;
    if ( page > MAX_POOL_PAGES ) return false;
    poolPagesRef.current[id] = page;
    let more: PhotoEntry[] = [];
    try {
      more = await fetchMediaPool(
        id,
        selectedObsTypes.length > 0
          ? selectedObsTypes
          : undefined,
        selectedSexes.length > 0
          ? selectedSexes
          : undefined,
        page,
      );
    } catch {
      return false;
    }
    const existing = new Set( pool.map( e => e.observationUuid ) );
    let addedAny = false;
    for ( const entry of more ) {
      if ( !existing.has( entry.observationUuid ) ) {
        pool.push( entry );
        addedAny = true;
      }
    }
    return addedAny;
  }, [fetchMediaPool, selectedObsTypes, selectedSexes] );

  // Returns unused photos in a pool, fetching more pages from the API until at least one
  // fresh photo is available or the taxon's observations are exhausted.
  const unusedWithRefill = useCallback( async (
    id: number | null,
    pool: PhotoEntry[],
  ): Promise<PhotoEntry[]> => {
    let unused = unusedIn( pool );
    while ( unused.length === 0 && id != null ) {
      // eslint-disable-next-line no-await-in-loop
      const added = await refillPool( id, pool );
      if ( !added ) break;
      unused = unusedIn( pool );
    }
    return unused;
  }, [refillPool, unusedIn] );

  const startRound = useCallback( async (
    targetPool: PhotoEntry[],
    lookalikePool: PhotoEntry[],
    nextLookalike?: TaxonInfo,
  ) => {
    // Clear the observation UUID immediately so the previous round's species name
    // does not flash while the next round's photo and state are loading.
    setCurrentObservationUuid( null );
    // Always pick a pool fairly (50/50). Never re-show a photo and never fall back to
    // the other pool: draw only from unused entries, paging in more from the API as needed.
    const showTarget = Math.random( ) < 0.5;
    const chosen = showTarget
      ? { id: taxonId, pool: targetPool }
      : { id: lookalikeIdRef.current, pool: lookalikePool };
    const unused = await unusedWithRefill( chosen.id, chosen.pool );

    const entry = unused.length > 0
      ? unused[Math.floor( Math.random( ) * unused.length )]
      : null;
    if ( entry ) addUsedUuid( taxonId, entry.observationUuid, usedUuidsRef.current );

    // Resolve the subject detection for the chosen photo *before* showing it, so the
    // image renders already cropped to the subject instead of snapping into place
    // after a visible delay. This is normally instant, since the photo was already
    // preloaded while the previous round was being played.
    if ( entry && mediaType === "photo" ) await resolveSubjectDetectionForUri( entry.url );

    // Only now update the displayed lookalike, so the previous round's reveal screen
    // doesn't spoil the upcoming species while this round's photo was still being
    // fetched above.
    if ( nextLookalike ) setLookalike( nextLookalike );
    setIsTargetShown( chosen.id === taxonId );
    setCurrentPhotoUrl( entry?.url ?? null );
    setImageLoading( !!entry?.url && mediaType === "photo" );
    setCurrentObservationUuid( entry?.observationUuid ?? null );
    setGuessedTarget( null );
    setPhase( "playing" );

    // Preload the next 5 images and their subject detection for each pool so that
    // when those images are shown they appear instantly, already cropped to the
    // subject, with no delay or shift.
    if ( mediaType !== "photo" ) return;
    const PRELOAD_COUNT = 5;
    const upcoming = [
      ...unusedIn( targetPool ).slice( 0, PRELOAD_COUNT ),
      ...unusedIn( lookalikePool ).slice( 0, PRELOAD_COUNT ),
    ];
    prefetch( upcoming.map( e => e.url ) );
    upcoming.forEach( e => preloadSubjectDetectionForUri( e.url ) );
  }, [mediaType, taxonId, unusedIn, unusedWithRefill] );

  // Adds why each entry can't be used in the game, if it can't: its predicted range doesn't
  // overlap the target's, or it hasn't been observed within LOOKALIKE_RADIUS_KM of location.
  // Checks that can't be made (no range for either species, no location, a failed request)
  // reject nothing.
  const checkLookalikes = useCallback( async <T extends { taxonId: number }>(
    entries: T[],
    location: UserLocation | null,
  ): Promise<( T & { rejection?: LookalikeRejection } )[]> => {
    const rangeKey = ( id: number ) => `${taxonId}:${id}`;
    const unchecked = entries.filter( e => !rangeCacheRef.current.has( rangeKey( e.taxonId ) ) );
    if ( unchecked.length > 0 ) {
      // Only species have ranges, so a subspecies takes its parent's
      const parentId = targetAncestorIdsRef.current.filter( id => id !== taxonId ).at( -1 );
      const targetRange = await fetchRangePixels( taxonId ).catch( ( ) => null )
        ?? ( parentId
          ? await fetchRangePixels( parentId ).catch( ( ) => null )
          : null );
      await Promise.all( unchecked.map( async ( { taxonId: id } ) => {
        const range = targetRange && await fetchRangePixels( id ).catch( ( ) => null );
        rangeCacheRef.current.set( rangeKey( id ), targetRange && range
          ? rangesOverlap( targetRange, range )
          : null );
      } ) );
    }
    const isNear = async ( id: number ) => {
      if ( !location ) return true;
      const key = `${mediaType}:${location.latitude},${location.longitude}:${id}`;
      const known = nearbyCacheRef.current.get( key );
      if ( known !== undefined ) return known;
      const near = await isFoundNear( id, location, mediaType );
      if ( near === null ) return true;
      nearbyCacheRef.current.set( key, near );
      return near;
    };
    return Promise.all( entries.map( async entry => {
      if ( rangeCacheRef.current.get( rangeKey( entry.taxonId ) ) === false ) {
        return { ...entry, rejection: "range" as const };
      }
      return await isNear( entry.taxonId )
        ? entry
        : { ...entry, rejection: "distance" as const };
    } ) );
  }, [mediaType, taxonId] );

  // Scans up to 2000 random observations of taxonId near the user's location and returns all
  // species-level taxa that appeared as alternate identifications, sorted by frequency.
  // Stops fetching early once lookalikes the game can use are found. Results are cached in
  // persistent storage.
  const findMisidentifiedLookalikes = useCallback( async (
    id: number,
    targetAncestorIds: number[],
    prefetchedLocation?: { latitude: number; longitude: number } | null,
  ): Promise<{
    topId: number | null;
    entries: { taxonId: number; count: number; observationUuids: string[] }[];
    obsScanned: number;
  }> => {
    const cached = getCachedLookalikes( id, mediaType );
    if ( cached ) {
      // Recompute from the cached entries so ones cached before lineage filtering drop out
      const recomputed = computeLookalikesFromObs( [], id, targetAncestorIds, cached.entries );
      return { ...recomputed, obsScanned: cached.obsScanned };
    }

    const location = prefetchedLocation ?? await fetchCoarseUserLocation( );
    const locationParams = location
      ? `&lat=${location.latitude}&lng=${location.longitude}&radius=${LOOKALIKE_RADIUS_KM}`
      : "";
    const baseUrl = `${INATURALIST_API}/observations`
      + `?taxon_id=${id}${locationParams}${mediaQueryParam( mediaType )}`
      + "&per_page=200&order_by=random";

    const PAGE_BATCH = 2;
    const MAX_PAGES = MAX_LOOKALIKE_OBS / 200;
    const allResults: unknown[] = [];

    for ( let page = 1; page <= MAX_PAGES; page += PAGE_BATCH ) {
      const pageNums = [page, page + 1].filter( p => p <= MAX_PAGES );
      // eslint-disable-next-line no-await-in-loop
      const responses = await Promise.all( pageNums.map( p => fetch( `${baseUrl}&page=${p}` ) ) );
      for ( const res of responses ) {
        if ( res.ok ) {
          // eslint-disable-next-line no-await-in-loop
          const d = await res.json( );
          allResults.push( ...( d.results ?? [] ) );
        }
      }
      const interim = computeLookalikesFromObs( allResults, id, targetAncestorIds );
      // eslint-disable-next-line no-await-in-loop
      const checked = await checkLookalikes( interim.entries, location );
      if ( checked.some( e => !e.rejection ) ) break;
    }

    const result = computeLookalikesFromObs( allResults, id, targetAncestorIds );
    const cacheEntry: LookalikeCacheEntry = {
      ...result,
      obsScanned: allResults.length,
    };
    setCachedLookalikes( id, mediaType, cacheEntry );

    return { ...result, obsScanned: allResults.length };
  }, [mediaType, checkLookalikes] );

  // Fetches basic taxon info (name, common name) by ID.
  const fetchTaxonInfo = useCallback( async ( id: number ): Promise<TaxonInfo | null> => {
    const res = await fetch(
      `${INATURALIST_API}/taxa/${id}`
        + "?fields=preferred_common_name,name",
    );
    if ( !res.ok ) return null;
    const data = await res.json( );
    const t = data.results?.[0];
    if ( !t ) return null;
    return {
      id,
      name: t.name,
      preferredCommonName: t.preferred_common_name,
    };
  }, [] );

  // Adds names to the entries, for the list of lookalikes
  const fetchLookalikeNames = useCallback( async (
    entries: Omit<LookalikeEntry, "name" | "commonName">[],
  ): Promise<LookalikeEntry[]> => {
    const requests = [];
    for ( let i = 0; i < entries.length; i += TAXA_PER_REQUEST ) {
      const ids = entries.slice( i, i + TAXA_PER_REQUEST ).map( e => e.taxonId ).join( "," );
      requests.push(
        fetch( `${INATURALIST_API}/taxa/${ids}?fields=preferred_common_name,name` )
          .then( async res => ( res.ok
            ? ( await res.json( ) ).results ?? []
            : [] ) )
          .catch( ( ) => [] ),
      );
    }
    const taxa: { id: number; name: string; preferred_common_name?: string }[]
      = ( await Promise.all( requests ) ).flat( );
    const taxaById = new Map( taxa.map( taxon => [taxon.id, taxon] ) );
    return entries.map( entry => {
      const taxon = taxaById.get( entry.taxonId );
      return {
        ...entry,
        name: taxon?.name ?? String( entry.taxonId ),
        commonName: taxon?.preferred_common_name,
      };
    } );
  }, [] );

  const noMediaKey = useCallback(
    ( id: number ) => [mediaType, selectedObsTypes, selectedSexes, id].join( ":" ),
    [mediaType, selectedObsTypes, selectedSexes],
  );

  // Fetches what the game needs to show a lookalike, or null if it can't be shown.
  const fetchCandidate = useCallback( async (
    id: number,
    weight: number,
  ): Promise<LookalikeCandidate | null> => {
    const [info, pool] = await Promise.all( [
      fetchTaxonInfo( id ),
      fetchMediaPool(
        id,
        selectedObsTypes.length > 0
          ? selectedObsTypes
          : undefined,
        selectedSexes.length > 0
          ? selectedSexes
          : undefined,
      ),
    ] );
    if ( pool.length === 0 ) setNoMediaKeys( prev => new Set( prev ).add( noMediaKey( id ) ) );
    return info && pool.length > 0
      ? { info, pool, weight }
      : null;
  }, [fetchMediaPool, fetchTaxonInfo, noMediaKey, selectedObsTypes, selectedSexes] );

  // Fetches another batch of random observations of the target taxon and merges any
  // newly found misidentifications into the cached lookalike data and the modal display.
  const handleFetchMoreObservations = useCallback( async ( ) => {
    setIsFetchingMoreObs( true );
    try {
      const cached = getCachedLookalikes( taxonId, mediaType );
      const baseObsScanned = cached?.obsScanned ?? obsScannedCount;
      const seedEntries = cached?.entries ?? [];

      const location = userLocationRef.current;
      const locationParams = location
        ? `&lat=${location.latitude}&lng=${location.longitude}&radius=${LOOKALIKE_RADIUS_KM}`
        : "";
      const baseUrl = `${INATURALIST_API}/observations`
        + `?taxon_id=${taxonId}${locationParams}${mediaQueryParam( mediaType )}`
        + `&per_page=${LOOKALIKE_PAGE_SIZE}&order_by=random`;
      const startPage = Math.floor( baseObsScanned / LOOKALIKE_PAGE_SIZE ) + 1;
      const pageCount = FETCH_MORE_OBS_COUNT / LOOKALIKE_PAGE_SIZE;
      const pages = Array.from( { length: pageCount }, ( _, i ) => startPage + i );

      const responses = await Promise.all( pages.map( p => fetch( `${baseUrl}&page=${p}` ) ) );
      const newResults: unknown[] = [];
      for ( const res of responses ) {
        if ( res.ok ) {
          // eslint-disable-next-line no-await-in-loop
          const d = await res.json( );
          newResults.push( ...( d.results ?? [] ) );
        }
      }

      const merged = computeLookalikesFromObs(
        newResults,
        taxonId,
        targetAncestorIdsRef.current,
        seedEntries,
      );
      const newObsScanned = baseObsScanned + newResults.length;
      setCachedLookalikes( taxonId, mediaType, {
        entries: merged.entries,
        topId: merged.topId,
        obsScanned: newObsScanned,
      } );
      setObsScannedCount( newObsScanned );
      const checkedEntries = await checkLookalikes( merged.entries, location );
      setUsedMisidentifications( checkedEntries.length > 0 );

      // Add any newly discovered species to the game's candidate pool so the IDing
      // game actually uses every lookalike surfaced by the "? List", not just the
      // ones known at initial load time.
      const existingCandidateIds = new Set(
        lookalikeCandidatesRef.current.map( c => c.info.id ),
      );
      const newWeightedCandidates = checkedEntries.filter(
        e => !e.rejection
          && !isInTargetLineage( e.taxonId, taxonId, targetAncestorIdsRef.current )
          && !existingCandidateIds.has( e.taxonId ),
      );
      if ( newWeightedCandidates.length > 0 ) {
        const newCandidateResults = await Promise.all(
          newWeightedCandidates.map( e => fetchCandidate( e.taxonId, e.count ) ),
        );
        const validNewCandidates = newCandidateResults.filter(
          ( r ): r is LookalikeCandidate => r !== null,
        );
        if ( validNewCandidates.length > 0 ) {
          lookalikeCandidatesRef.current = [
            ...lookalikeCandidatesRef.current,
            ...validNewCandidates,
          ];
        }
      }

      setLookalikesData( await fetchLookalikeNames( checkedEntries ) );
    } finally {
      setIsFetchingMoreObs( false );
    }
  }, [
    taxonId,
    obsScannedCount,
    fetchCandidate,
    fetchLookalikeNames,
    mediaType,
    checkLookalikes,
  ] );

  useEffect( ( ) => {
    let cancelled = false;

    const loadGame = async ( ) => {
      try {
        const taxonRes = await fetch(
          `${INATURALIST_API}/taxa/${taxonId}`
            + "?fields=ancestor_ids,preferred_common_name,name,rank",
        );
        const taxonData = await taxonRes.json( );
        const taxon = taxonData.results?.[0];
        if ( !taxon || cancelled ) return;
        const targetAncestorIds: number[] = taxon.ancestor_ids ?? [];
        targetAncestorIdsRef.current = targetAncestorIds;
        setTarget( {
          id: taxonId,
          name: taxon.name,
          preferredCommonName: taxon.preferred_common_name,
        } );

        // Fetch user location once so it can be reused for both lookalike detection
        // and candidate filtering without duplicate GPS/network calls.
        const userLocation = await fetchCoarseUserLocation( );
        userLocationRef.current = userLocation;

        // Find the most-confused species via identification disagreements.
        const {
          entries: misidentEntries,
          obsScanned,
        } = await findMisidentifiedLookalikes( taxonId, targetAncestorIds, userLocation );

        const checkedEntries = await checkLookalikes( misidentEntries, userLocation );
        if ( cancelled ) return;

        // Fetch names for the list of lookalikes in the background so the game starts
        // immediately without waiting.
        setLookalikesData( [] );
        setUsedMisidentifications( checkedEntries.length > 0 );
        setObsScannedCount( obsScanned );
        fetchLookalikeNames( checkedEntries ).then( withNames => {
          if ( !cancelled ) setLookalikesData( withNames );
        } );

        // Build weighted candidate list from the misidentified species that can be used.
        const weightedCandidates: { id: number; weight: number }[] = checkedEntries
          .filter( e => !e.rejection )
          .map( e => ( { id: e.taxonId, weight: e.count } ) );

        if ( weightedCandidates.length === 0 ) {
          if ( !cancelled ) setLoadError( t( "No-similar-species-found-to-compare-against" ) );
          return;
        }

        const targetPool = await fetchMediaPool(
          taxonId,
          selectedObsTypes.length > 0
            ? selectedObsTypes
            : undefined,
          selectedSexes.length > 0
            ? selectedSexes
            : undefined,
        );
        if ( cancelled ) return;
        if ( targetPool.length === 0 ) {
          if ( !cancelled ) {
            setLoadError( mediaType === "sound"
              ? t( "Not-enough-sounds-found-for-this-species" )
              : t( "Not-enough-photos-found-for-this-species" ) );
          }
          return;
        }

        // Find the first viable lookalike sequentially so the game starts immediately.
        let firstLookalike: LookalikeCandidate | null = null;
        let firstIndex = -1;
        for ( let i = 0; i < weightedCandidates.length; i += 1 ) {
          if ( cancelled ) return;
          const { id: candidateId, weight } = weightedCandidates[i];
          // Sequential fetching is intentional: we try each candidate until one has photos.
          // eslint-disable-next-line no-await-in-loop
          const candidate = await fetchCandidate( candidateId, weight );
          if ( candidate ) {
            firstLookalike = candidate;
            firstIndex = i;
            break;
          }
        }

        if ( cancelled ) return;

        if ( !firstLookalike ) {
          if ( !cancelled ) {
            setLoadError( mediaType === "sound"
              ? t( "Not-enough-sounds-found-for-this-species-pair" )
              : t( "Not-enough-photos-found-for-this-species-pair" ) );
          }
          return;
        }

        lookalikeCandidatesRef.current = [firstLookalike];
        targetPoolRef.current = targetPool;
        lookalikePoolRef.current = firstLookalike.pool;
        lookalikeIdRef.current = firstLookalike.info.id;

        setLookalike( firstLookalike.info );

        startRound( targetPool, firstLookalike.pool );

        // Load remaining lookalike candidates in the background so future rounds
        // rotate through all species weighted by misidentification frequency.
        const remainingCandidates = weightedCandidates.filter( ( _, i ) => i !== firstIndex );
        Promise.all(
          remainingCandidates.map( ( { id, weight } ) => fetchCandidate( id, weight ) ),
        ).then( results => {
          if ( cancelled ) return;
          const valid = results.filter( ( r ): r is LookalikeCandidate => r !== null );
          const existingIds = new Set( lookalikeCandidatesRef.current.map( c => c.info.id ) );
          const newCandidates = valid.filter( c => !existingIds.has( c.info.id ) );
          if ( newCandidates.length > 0 ) {
            lookalikeCandidatesRef.current = [...lookalikeCandidatesRef.current, ...newCandidates];
          }
        } ).catch( ( ) => { /* best-effort */ } );
      } catch ( _e ) {
        if ( !cancelled ) setLoadError( t( "Failed-to-load-game-data-Please-try-again" ) );
      }
    };

    loadGame( );
    return ( ) => { cancelled = true; };
  }, [
    taxonId,
    fetchMediaPool,
    fetchCandidate,
    fetchLookalikeNames,
    findMisidentifiedLookalikes,
    checkLookalikes,
    startRound,
    selectedObsTypes,
    selectedSexes,
    mediaType,
    t,
  ] );

  const handleGuess = useCallback( ( guessIsTarget: boolean ) => {
    const correct = guessIsTarget === isTargetShown;
    setGuessedTarget( guessIsTarget );
    if ( correct ) setScore( prev => prev + 1 );
    setTotalGuesses( prev => prev + 1 );
    recordGuess( taxonId, correct );
    setPhase( "revealed" );
  }, [isTargetShown, taxonId] );

  const handleSkip = useCallback( ( ) => {
    setGuessedTarget( "skip" );
    setPhase( "revealed" );
  }, [] );

  const handleNext = useCallback( ( ) => {
    setRound( prev => prev + 1 );
    const selected = selectWeightedLookalike( );
    if ( selected ) {
      lookalikePoolRef.current = selected.pool;
      lookalikeIdRef.current = selected.info.id;
    }
    startRound( targetPoolRef.current, lookalikePoolRef.current, selected?.info );
  }, [startRound, selectWeightedLookalike] );

  const accuracyStr = totalGuesses > 0
    ? t( "Species-game-score-with-accuracy", {
      score,
      total: totalGuesses,
      percent: Math.round( ( score / totalGuesses ) * 100 ),
    } )
    : t( "Species-game-score", { score: 0, total: 0 } );

  const windowHeight = Dimensions.get( "window" ).height;
  const modalContainerStyle = { maxHeight: windowHeight * 0.82, flex: 1 };

  const targetLabel = target
    ? taxonLabel( target )
    : "";
  const rejectionReason = ( { rejection, taxonId: id }: LookalikeEntry ): string | null => {
    const isSound = mediaType === "sound";
    if ( rejection === "range" ) {
      return t( "Not-used-range-does-not-overlap", { taxon: targetLabel } );
    }
    if ( rejection === "distance" ) {
      return isSound
        ? t( "Not-used-no-sounds-within-X-km", { distance: LOOKALIKE_RADIUS_KM } )
        : t( "Not-used-no-photos-within-X-km", { distance: LOOKALIKE_RADIUS_KM } );
    }
    if ( noMediaKeys.has( noMediaKey( id ) ) ) {
      return isSound
        ? t( "Not-used-no-suitable-sounds-found" )
        : t( "Not-used-no-suitable-photos-found" );
    }
    return null;
  };
  // The ones in the game first, then the rejected ones
  const lookalikesWithReasons = lookalikesData.map(
    entry => ( { ...entry, reason: rejectionReason( entry ) } ),
  );
  const listedLookalikes = [
    ...lookalikesWithReasons.filter( e => !e.reason ).slice( 0, MAX_LISTED_LOOKALIKES ),
    ...lookalikesWithReasons.filter( e => e.reason ),
  ];

  const lookalikesModalContent = (
    <View
      className="bg-white rounded-t-3xl"
      style={modalContainerStyle}
    >
      <View className="items-center pt-3 pb-1">
        <View className="w-10 h-1 bg-lightGray rounded-full" />
      </View>
      <Body1 className="text-center font-bold px-4 pt-2 pb-1">
        {t( "Why-these-species" )}
      </Body1>

      <ScrollView className="px-4" style={gameStyles.modalScrollView}>
        {usedMisidentifications
          ? (
            <>
              <Body2 className="text-center text-darkGray pb-3">
                {t( "Species-game-lookalikes-explanation", {
                  count: obsScannedCount,
                  taxon: targetLabel,
                } )}
              </Body2>
              {lookalikesData.length === 0
                ? <ActivityIndicator />
                : listedLookalikes.map( entry => (
                  <View key={entry.taxonId} className="mb-4 p-3 bg-lightGray rounded-lg">
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setShowLookalikesModal( false );
                        navigation.navigate(
                          "TaxonDetails" as never,
                          { id: entry.taxonId } as never,
                        );
                      }}
                    >
                      <Body1 className="font-bold text-inatGreen">
                        {entry.commonName ?? entry.name}
                      </Body1>
                      {entry.commonName && (
                        <Body2 className="italic text-inatGreen">{entry.name}</Body2>
                      )}
                    </Pressable>
                    <Body2 className="mt-1">
                      {t( "Misidentified-X-times", { count: entry.count } )}
                    </Body2>
                    {entry.reason && (
                      <Body2 className="mt-1 text-warningRed">{entry.reason}</Body2>
                    )}
                    <View className="flex-row flex-wrap mt-1 gap-x-3">
                      {entry.observationUuids.map( ( uuid, i ) => (
                        <Pressable
                          accessibilityRole="button"
                          key={uuid}
                          onPress={() => {
                            setShowLookalikesModal( false );
                            navigation.navigate(
                              "ObsDetails" as never,
                              { uuid } as never,
                            );
                          }}
                        >
                          <Body2 className="text-inatGreen underline">
                            {t( "Obs-X--short", { number: i + 1 } )}
                          </Body2>
                        </Pressable>
                      ) )}
                    </View>
                  </View>
                ) )}
            </>
          )
          : (
            <Body2 className="text-center text-darkGray pb-3">
              {t( "Species-game-no-misidentification-data", {
                taxon: lookalike
                  ? taxonLabel( lookalike )
                  : "",
              } )}
            </Body2>
          )}
        {lookalike && (
          <View className="pt-2 pb-2">
            <Button
              text={t( "SEARCH-X-MORE-OBSERVATIONS", { count: 400 } )}
              onPress={handleFetchMoreObservations}
              disabled={isFetchingMoreObs}
              loading={isFetchingMoreObs}
              className="w-full"
            />
          </View>
        )}
        <View className="pt-2 pb-6">
          <Button
            text={t( "CLOSE" )}
            onPress={() => setShowLookalikesModal( false )}
            level="focus"
            className="w-full"
          />
        </View>
      </ScrollView>
    </View>
  );

  const lookalikesModal = (
    <Modal
      showModal={showLookalikesModal}
      closeModal={() => setShowLookalikesModal( false )}
      modal={lookalikesModalContent}
      // the swipe-to-dismiss gesture swallows the ScrollView's pan gesture
      disableSwipeDirection
    />
  );

  const lookalikesButton = (
    <Pressable
      accessibilityRole="button"
      className="w-11 h-11 items-center justify-center"
      onPress={() => setShowLookalikesModal( true )}
      accessibilityLabel={t( "Why-these-species" )}
    >
      <Body1 className="text-inatGreen font-bold">?</Body1>
    </Pressable>
  );

  if ( phase === "loading" || !target || !lookalike ) {
    return (
      <SharedStackViewWrapper>
        {lookalikesModal}
        <View
          // eslint-disable-next-line max-len
          className="flex-row items-center justify-between px-3 py-2 bg-white border-b border-lightGray"
        >
          <BackButton inCustomHeader />
          {/* With every lookalike rejected there's no game, but the list says why */}
          {loadError && lookalikesData.length > 0 && lookalikesButton}
        </View>
        <View className="flex-1 items-center justify-center px-6">
          {loadError
            ? <Body1 className="text-center text-warningRed">{loadError}</Body1>
            : <ActivityIndicator />}
        </View>
      </SharedStackViewWrapper>
    );
  }

  const isSkip = guessedTarget === "skip";
  const isCorrect = !isSkip && guessedTarget === isTargetShown;
  const shownTaxon = isTargetShown
    ? target!
    : lookalike!;

  const bottomPanelStyle = { paddingBottom: Math.max( 8, bottomInset ) };

  let resultHeaderColor = "text-warningRed";
  if ( isCorrect ) {
    resultHeaderColor = "text-inatGreen";
  } else if ( isSkip ) {
    resultHeaderColor = "text-darkGray";
  }

  const filterModalContent = (
    <View
      className="bg-white rounded-t-3xl"
      style={modalContainerStyle}
    >
      <View className="items-center pt-3 pb-1">
        <View className="w-10 h-1 bg-lightGray rounded-full" />
      </View>
      <Body1 className="text-center font-bold px-4 pt-2 pb-1">
        {t( "Filter-by-life-stage" )}
      </Body1>

      <ScrollView className="px-4" style={gameStyles.modalScrollView}>
        <View className="flex-row gap-2 pb-3">
          {MEDIA_TYPES.map( m => (
            <View key={m.value} className="flex-1">
              <Button
                className="w-full"
                text={optionLabels[m.value]}
                level={mediaType === m.value
                  ? "focus"
                  : undefined}
                onPress={() => {
                  if ( m.value === mediaType ) return;
                  setLoadError( null );
                  setCurrentPhotoUrl( null );
                  setMediaType( m.value );
                }}
              />
            </View>
          ) )}
        </View>
        <Body2 className="text-center text-darkGray pb-3">
          {t( "Select-one-or-more-life-stages-to-filter-observations" )}
        </Body2>

        {OBSERVATION_TYPES.map( obsType => {
          const isSelected = selectedObsTypes.includes( obsType.value );
          return (
            <Pressable
              key={obsType.value}
              onPress={() => {
                setSelectedObsTypes( prev => (
                  isSelected
                    ? prev.filter( v => v !== obsType.value )
                    : [...prev, obsType.value]
                ) );
              }}
              style={[
                gameStyles.filterCheckbox,
                isSelected && gameStyles.filterCheckboxSelected,
              ]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
            >
              <Body1>
                {isSelected
                  ? "✓ "
                  : "  "}
                {optionLabels[obsType.value]}
              </Body1>
            </Pressable>
          );
        } )}

        <Body1 className="text-center font-bold px-4 pt-4 pb-1">
          {t( "Filter-by-sex" )}
        </Body1>
        {SEX_TYPES.map( sexType => {
          const isSelected = selectedSexes.includes( sexType.value );
          return (
            <Pressable
              key={sexType.value}
              onPress={() => {
                setSelectedSexes( prev => (
                  isSelected
                    ? prev.filter( v => v !== sexType.value )
                    : [...prev, sexType.value]
                ) );
              }}
              style={[
                gameStyles.filterCheckbox,
                isSelected && gameStyles.filterCheckboxSelected,
              ]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
            >
              <Body1>
                {isSelected
                  ? "✓ "
                  : "  "}
                {optionLabels[sexType.value]}
              </Body1>
            </Pressable>
          );
        } )}

        <View className="pt-4 pb-6 gap-2">
          <Button
            text={t( "APPLY" )}
            onPress={() => setShowFilterModal( false )}
            level="focus"
            className="w-full"
          />
          <Button
            text={t( "CLEAR-FILTERS" )}
            onPress={() => {
              setSelectedObsTypes( [] );
              setSelectedSexes( [] );
            }}
            className="w-full"
          />
        </View>
      </ScrollView>
    </View>
  );

  return (
    <SharedStackViewWrapper>
      {/* Filter modal */}
      <Modal
        showModal={showFilterModal}
        closeModal={() => setShowFilterModal( false )}
        modal={filterModalContent}
        // the swipe-to-dismiss gesture swallows the ScrollView's pan gesture
        disableSwipeDirection
      />

      {lookalikesModal}

      {/* Header bar */}
      <View
        // eslint-disable-next-line max-len
        className="flex-row items-center justify-between px-3 py-2 bg-white border-b border-lightGray"
      >
        <BackButton inCustomHeader />
        <Body2 className="font-bold">{accuracyStr}</Body2>
        <View className="flex-row gap-1">
          <Pressable
            accessibilityRole="button"
            className="w-11 h-11 items-center justify-center"
            onPress={() => setShowFilterModal( true )}
            accessibilityLabel={
              selectedObsTypes.length > 0 || selectedSexes.length > 0
                ? t( "Filter-active" )
                : t( "Open-filter" )
            }
          >
            {/* eslint-disable i18next/no-literal-string */}
            <Body1 className={`font-bold ${selectedObsTypes.length > 0 || selectedSexes.length > 0
              ? "text-inatGreen"
              : "text-darkGray"}`}
            >
              ≡
            </Body1>
            {/* eslint-enable i18next/no-literal-string */}
          </Pressable>
          {lookalikesButton}
        </View>
      </View>

      {/* Photo area — square to match crop */}
      <View
        // We need these dynamic dimensions to keep the image square
        // eslint-disable-next-line react-native/no-inline-styles
        style={{ width: windowWidth, height: windowWidth }}
        className="overflow-hidden"
      >
        {mediaType === "sound" && ( currentPhotoUrl
          ? (
            <View className="flex-1 bg-black justify-center">
              <SoundContainer
                key={currentPhotoUrl}
                sizeClass="w-full"
                sound={{ file_url: currentPhotoUrl }}
                isVisible
                autoPlay
              />
            </View>
          )
          : (
            <View className="flex-1 bg-lightGray items-center justify-center">
              <ActivityIndicator />
            </View>
          ) )}
        {mediaType === "photo" && ( currentPhotoUrl
          ? (
            <>
              <IdentifyPhoto
                // Remount per photo so each frames to its own subject.
                key={currentPhotoUrl}
                ref={photoRef}
                uri={currentPhotoUrl}
                size={windowWidth}
                brightness={liveBrightness}
                onScaleChange={handleScaleChange}
                onLoad={() => setImageLoading( false )}
                onError={() => setImageLoading( false )}
              />
              {imageLoading && (
                <View
                  className="absolute inset-0 bg-lightGray items-center justify-center"
                  style={{ ...StyleSheet.absoluteFillObject }}
                >
                  <ActivityIndicator />
                </View>
              )}
            </>
          )
          : (
            <View className="flex-1 bg-lightGray items-center justify-center">
              <ActivityIndicator />
            </View>
          ) )}
      </View>

      {/* Zoom + brightness sliders (below the image, not covering it) */}
      {mediaType === "photo" && (
        <ZoomBrightnessSliders
          liveZoomScale={liveZoomScale}
          brightnessStops={brightnessStops}
          exposureStopsMin={EXPOSURE_STOPS_MIN}
          exposureStopsMax={EXPOSURE_STOPS_MAX}
          onZoomChange={handleZoomChange}
          onZoomComplete={( ) => photoRef.current?.saveCrop( )}
          brightnessLiveStops={liveStops}
          onBrightnessComplete={handleBrightnessComplete}
          zoomAccessibilityLabel={t( "Adjust-zoom" )}
          brightnessAccessibilityLabel={t( "Adjust-brightness" )}
        />
      )}

      {/* Bottom panel */}
      <View className="bg-white px-4 pt-2" style={bottomPanelStyle}>
        {phase === "playing"
          ? (
            <>
              <Body2 className="text-center text-darkGray mb-2">
                {t( "Is-this-taxon", { taxon: taxonLabel( target ) } )}
              </Body2>
              <View className="flex-row mb-3 gap-2" style={gameStyles.buttonRow}>
                <View className="flex-1">
                  <Button
                    className="w-full h-full"
                    text={t( "YES" )}
                    level="focus"
                    onPress={() => handleGuess( true )}
                  />
                </View>
                <View className="flex-1">
                  <Button
                    className="w-full h-full"
                    text={t( "IDK--dont-know" )}
                    onPress={handleSkip}
                  />
                </View>
                <View className="flex-1">
                  <Button
                    className="w-full h-full"
                    text={t( "NO" )}
                    onPress={() => handleGuess( false )}
                  />
                </View>
              </View>
            </>
          )
          : (
            <View className="mb-3">
              <Button
                className="w-full mb-2"
                text={t( "NEXT" )}
                level="focus"
                onPress={handleNext}
              />
              {currentObservationUuid && (
                <Pressable
                  accessibilityRole="button"
                  className="items-center justify-center py-1"
                  onPress={() => navigation.navigate(
                    "ObsDetails" as never,
                    { uuid: currentObservationUuid } as never,
                  )}
                >
                  <Body2 className={`text-center italic underline ${resultHeaderColor}`}>
                    {t( "Common-name-with-scientific-name", {
                      commonName: taxonLabel( shownTaxon ),
                      scientificName: shownTaxon.name,
                    } )}
                  </Body2>
                </Pressable>
              )}
            </View>
          )}
      </View>
    </SharedStackViewWrapper>
  );
};

export default SpeciesGame;
