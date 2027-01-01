import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { SharedZoomableImageRef } from "components/MediaViewer/SharedZoomableImage";
import SharedZoomableImage from "components/MediaViewer/SharedZoomableImage";
import { ActivityIndicator } from "components/SharedComponents";
import {
  Pressable, Text, TextInput, View,
} from "components/styledComponents";
import i18n from "i18next";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from "react";
import { AppState, FlatList, useWindowDimensions } from "react-native";
import Photo from "realmModels/Photo";
import type { RealmObservation } from "realmModels/types";
import type { GearKind } from "sharedHelpers/gearNicknames";
import type { ImageZoomTransform } from "sharedHelpers/imageZoomTransformToCrop";
import orderCameraPairs from "sharedHelpers/orderCameraPairs";
import type { PhotoCameraInfo } from "sharedHelpers/photoCameraInfo";
import type { GearComparison } from "sharedHelpers/qualityShufflePValue";
import qualityShufflePValue from "sharedHelpers/qualityShufflePValue";
import { useBackfillCameraInfo, useGearNicknames, useTranslation } from "sharedHooks";
import { zustandStorage } from "stores/useStore";

const { useQuery } = RealmContext;

type Setting = "focalLength" | "shutterSpeed" | "aperture" | "iso" | "focusDistance";
const SETTINGS: Setting[] = ["focalLength", "focusDistance", "shutterSpeed", "aperture", "iso"];
const VOTES_KEY = "camera-pair-votes";
const ZOOMS_KEY = "camera-pair-zooms";
const TOLERANCE_KEY = "camera-pair-tolerance";

// Zooms and votes to save, by storage key. Each save rewrites every one of them,
// and saving after each pinch and vote wrote 44 MB in a 10-minute visit
// (perf_disk, Dec 31), so changes wait for a pause, for the screen to be left or
// for the app to leave the foreground.
const SAVE_DELAY_MS = 1000;
const unsaved = new Map<string, object>( );
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const saveNow = ( ) => {
  clearTimeout( saveTimer );
  unsaved.forEach( ( value, key ) => zustandStorage.setItem( key, JSON.stringify( value ) ) );
  unsaved.clear( );
};
const saveSoon = ( key: string, value: object ) => {
  unsaved.set( key, value );
  clearTimeout( saveTimer );
  saveTimer = setTimeout( saveNow, SAVE_DELAY_MS );
};

interface Entry {
  uuid: string;
  // ObservationPhoto uuid, stable across sessions
  photoUuid: string;
  gear: string;
  taxonId: number;
  taxonName: string;
  // Resolved when the pairs are built: a live Realm Photo would throw at
  // render once it's deleted, e.g. by a sync or an edit from ObsDetails
  uri?: string;
  info: PhotoCameraInfo;
  values: Partial<Record<Setting, number>>;
}

interface Pair {
  key: string;
  a: Entry;
  b: Entry;
  // Difference in distance to subject, relative to the nearer photo
  score: number;
}

// Which gear won a pair, keyed by the pair's sorted photo uuids
interface Vote {
  winner: string | "same";
}
type Votes = Record<string, Vote>;

const loadVotes = ( ): Votes => {
  const raw = zustandStorage.getItem( VOTES_KEY );
  if ( typeof raw !== "string" ) return {};
  try {
    return JSON.parse( raw ) as Votes;
  } catch {
    return {};
  }
};

// Pinch/pan position per photo, with the tile size it was set at. Offsets are
// in pixels and scale with the square tile, so a different width rescales them.
interface SavedZoom {
  size: number;
  transform: ImageZoomTransform;
}
let savedZooms: Record<string, SavedZoom> | undefined;
const loadZooms = ( ): Record<string, SavedZoom> => {
  if ( savedZooms ) return savedZooms;
  const raw = zustandStorage.getItem( ZOOMS_KEY );
  try {
    savedZooms = typeof raw === "string"
      ? JSON.parse( raw ) as Record<string, SavedZoom>
      : {};
  } catch {
    savedZooms = {};
  }
  return savedZooms;
};
// The same photo can appear in several pairs; every mounted tile showing it
// follows a pinch on any one of them.
type ZoomListener = ( zoom: SavedZoom ) => void;
const zoomListeners: Record<string, Set<ZoomListener>> = {};
const subscribeZoom = ( photoUuid: string, listener: ZoomListener ) => {
  const listeners = zoomListeners[photoUuid] ?? new Set<ZoomListener>( );
  zoomListeners[photoUuid] = listeners;
  listeners.add( listener );
  return ( ) => {
    listeners.delete( listener );
    if ( listeners.size === 0 ) delete zoomListeners[photoUuid];
  };
};
const saveZoom = ( photoUuid: string, zoom: SavedZoom, source: ZoomListener ) => {
  const zooms = loadZooms( );
  if ( zoom.transform.scale <= 1.001 ) {
    delete zooms[photoUuid];
  } else {
    zooms[photoUuid] = zoom;
  }
  saveSoon( ZOOMS_KEY, zooms );
  zoomListeners[photoUuid]?.forEach( listener => {
    if ( listener !== source ) listener( zoom );
  } );
};

// EXIF names, not nicknames, so votes keep matching their gear after a rename
const GEAR_SEPARATOR = " + ";
const gearLabel = ( info: PhotoCameraInfo ) => [info.camera, info.lens]
  .filter( Boolean ).join( GEAR_SEPARATOR ) || i18n.t( "Unknown-gear" );

// A gear label with camera and lens nicknames. A label of one name may be
// either a camera or a lens. A lens with an extender has the separator in its
// own name (Canon's "... USM + 1.4x"), so split at the first one only.
const nicknamedGear = (
  gear: string,
  nameGear: ( kind: GearKind, name?: string ) => string | undefined,
) => {
  const asCamera = nameGear( "camera", gear );
  if ( asCamera !== gear ) return asCamera;
  const asLens = nameGear( "lens", gear );
  if ( asLens !== gear ) return asLens;
  const at = gear.indexOf( GEAR_SEPARATOR );
  if ( at < 0 ) return gear;
  return [
    nameGear( "camera", gear.slice( 0, at ) ),
    nameGear( "lens", gear.slice( at + GEAR_SEPARATOR.length ) ),
  ].join( GEAR_SEPARATOR );
};

const voteKey = ( pair: Pair ) => [pair.a.photoUuid, pair.b.photoUuid].sort( ).join( "|" );

const voteResult = ( pair: Pair, votes: Votes ) => {
  const winner = votes[voteKey( pair )]?.winner;
  if ( winner === "same" ) return "same";
  if ( winner === pair.a.gear ) return "a";
  return winner === pair.b.gear
    ? "b"
    : undefined;
};

// Same key the preference breakdown uses for a gear combination
const gearKey = ( pair: Pair ) => [pair.a.gear, pair.b.gear].sort( ).join( "|" );

// "100 mm (160 mm equiv.)" → 160, "1/250 s" → 0.004, "f/5.6" → 5.6, "0.42 m" → 0.42
const parse = ( setting: Setting, raw = "" ): number | undefined => {
  const text = setting === "focalLength"
    ? raw.match( /\(([\d.]+) mm equiv/ )?.[1] ?? raw
    : raw;
  const fraction = text.match( /^1\/([\d.]+)/ );
  const value = fraction
    ? 1 / Number( fraction[1] )
    : parseFloat( text.replace( /^[^\d.]+/, "" ) );
  return Number.isFinite( value ) && value > 0
    ? value
    : undefined;
};

const differs = ( x?: string, y?: string ) => !!x && !!y && x !== y;

const compare = ( a: Entry, b: Entry ): number | null => {
  const x = a.values.focusDistance;
  const y = b.values.focusDistance;
  return x && y
    ? Math.abs( x - y ) / Math.min( x, y )
    : null;
};

// A crop context makes the zoom engine keep the transform on release
// instead of snapping back. The position is saved per photo on release and
// restored on mount, so it survives list recycling, navigation and relaunch.
const PairPhoto = ( { entry, size, onOpen }: {
  entry: Entry; size: number; onOpen: ( uuid: string ) => void;
} ) => {
  const [dims, setDims] = useState<{ width: number; height: number }>( );
  const zoomRef = useRef<SharedZoomableImageRef | null>( null );
  const { photoUuid } = entry;

  const applyZoom = useCallback( ( saved: SavedZoom ) => {
    if ( !zoomRef.current || size <= 0 || saved.size <= 0 ) return;
    const ratio = size / saved.size;
    const { transform } = saved;
    zoomRef.current.applyTransform( {
      scale: transform.scale,
      translateX: transform.translateX * ratio,
      translateY: transform.translateY * ratio,
      focalX: transform.focalX * ratio,
      focalY: transform.focalY * ratio,
    } );
  }, [size] );

  useEffect( ( ) => {
    const saved = loadZooms( )[photoUuid];
    if ( saved ) applyZoom( saved );
    return subscribeZoom( photoUuid, applyZoom );
  }, [photoUuid, applyZoom] );

  const rememberZoom = useCallback( ( ) => {
    if ( !zoomRef.current || size <= 0 ) return;
    saveZoom(
      photoUuid,
      { size, transform: zoomRef.current.readTransform( ) },
      applyZoom,
    );
  }, [photoUuid, size, applyZoom] );

  return (
    <SharedZoomableImage
      ref={zoomRef}
      uri={entry.uri}
      fullResolution
      style={{ width: size, height: size }}
      minScale={1}
      maxScale={20}
      isPinchEnabled
      isSingleFingerPanEnabled={false}
      isSingleTapEnabled
      onSingleTap={( ) => onOpen( entry.uuid )}
      onImageDimensionsChange={setDims}
      onInteractionEnd={rememberZoom}
      cropPanContext={dims && {
        imageWidth: dims.width,
        imageHeight: dims.height,
        viewportWidth: size,
        viewportHeight: size,
        cropSize: size,
      }}
    />
  );
};

// Swipe horizontally between the pair's photos; two fingers pinch/pan;
// one finger scrolls the list; tap opens the observation.
const VoteButton = ( { label, selected, onPress }: {
  label: string; selected: boolean; onPress: ( ) => void;
} ) => (
  <Pressable
    accessibilityRole="button"
    accessibilityState={{ selected }}
    onPress={onPress}
    className={`flex-1 mx-1 py-2 rounded border ${selected
      ? "bg-inatGreen border-inatGreen"
      : "border-lightGray"}`}
  >
    <Text className={`text-center text-sm ${selected
      ? "text-white font-bold"
      : ""}`}
    >
      {label}
    </Text>
  </Pressable>
);

const FIRST_COLOR = "#2563EB";
const SAME_COLOR = "#9CA3AF";
const UNDECIDED_COLOR = "#E5E7EB";
const SECOND_COLOR = "#DC2626";

// One stretch of a preference bar, labeled with its vote count. It starts at the
// width of its number and grows by its count, so a small share never cuts it off.
const BarSegment = ( { count, color, darkText = false }: {
  count: number; color: string; darkText?: boolean;
} ) => ( count > 0
  ? (
    <View
      className="justify-center px-1 shrink-0 basis-auto"
      style={{ flexGrow: count, backgroundColor: color }}
    >
      <Text
        numberOfLines={1}
        className={`text-xs font-bold text-center ${darkText
          ? "text-darkGray"
          : "text-white"}`}
      >
        {count}
      </Text>
    </View>
  )
  : null );

// One gear combination's pairs: votes for each side, "similar" votes, and
// pairs not yet voted on
interface BreakdownRow {
  key: string;
  first: string;
  second: string;
  firstWins: number;
  secondWins: number;
  same: number;
  undecided: number;
  // The votes that picked a winner
  comparisons: GearComparison[];
}

// Last p value per gear combination, so a vote recalculates only its own bar
const pValues = new Map<string, { votes: string; p: number }>( );
const pValueFor = ( { key, comparisons }: BreakdownRow ) => {
  // Sorted, because the list's order changes as pairs are decided, and the
  // p value would shift slightly with it
  const sorted = [...comparisons].sort( ( x, y ) => (
    `${x.firstPhoto}|${x.secondPhoto}` < `${y.firstPhoto}|${y.secondPhoto}`
      ? -1
      : 1
  ) );
  const votes = JSON.stringify( sorted );
  const known = pValues.get( key );
  if ( known?.votes === votes ) return known.p;
  const p = qualityShufflePValue( sorted );
  pValues.set( key, { votes, p } );
  return p;
};

// Enough digits that a value just over 0.05 doesn't read as 0.05
const formatPValue = ( p: number ) => p.toFixed( p < 0.1
  ? 3
  : 2 );

const PairItem = ( {
  pair, vote, onOpen, onVote, nameGear,
}: {
  pair: Pair;
  vote?: Vote;
  onOpen: ( uuid: string ) => void;
  onVote: ( pair: Pair, winner: string | "same" ) => void;
  nameGear: ( kind: GearKind, name?: string ) => string | undefined;
} ) => {
  const { t } = useTranslation( );
  const { width } = useWindowDimensions( );
  const [page, setPage] = useState( 0 );
  // Gear stays hidden until the user has voted and asks to see it, so
  // knowing the camera can't bias the choice
  const [revealed, setRevealed] = useState( false );
  const sameGear = pair.a.gear === pair.b.gear;
  return (
    <View className="mb-6">
      <Text className="font-bold mb-2 px-4">{pair.a.taxonName}</Text>
      <FlatList
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        data={[pair.a, pair.b]}
        keyExtractor={( _entry, index ) => `${index}`}
        onMomentumScrollEnd={e => setPage(
          Math.round( e.nativeEvent.contentOffset.x / width ),
        )}
        renderItem={( { item: entry } ) => (
          <PairPhoto entry={entry} size={width} onOpen={onOpen} />
        )}
      />
      <Text className="text-xs text-center mt-1">
        {t( "Photo-X-of-Y-swipe-to-compare", { number: page + 1, total: 2 } )}
      </Text>
      {!sameGear && (
        <View className="flex-row mt-2 px-3">
          <VoteButton
            label={t( "Photo-X-is-better", { number: 1 } )}
            selected={vote?.winner === pair.a.gear}
            onPress={( ) => onVote( pair, pair.a.gear )}
          />
          <VoteButton
            label={t( "Similar--comparison" )}
            selected={vote?.winner === "same"}
            onPress={( ) => onVote( pair, "same" )}
          />
          <VoteButton
            label={t( "Photo-X-is-better", { number: 2 } )}
            selected={vote?.winner === pair.b.gear}
            onPress={( ) => onVote( pair, pair.b.gear )}
          />
        </View>
      )}
      {!sameGear && vote && (
        <View className="mt-2 px-4 items-center">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: revealed }}
            onPress={( ) => setRevealed( current => !current )}
            className="py-1"
          >
            <Text className="text-sm underline">
              {revealed
                ? t( "Hide-gear" )
                : t( "Reveal-gear" )}
            </Text>
          </Pressable>
          {revealed && [pair.a, pair.b].map( ( entry, index ) => {
            const won = vote.winner === entry.gear;
            return (
              <Text
                key={entry.photoUuid}
                className={`text-sm mt-1 ${won
                  ? "font-bold text-inatGreen"
                  : ""}`}
              >
                {t( "Photo-X-gear", {
                  number: index + 1,
                  gear: nicknamedGear( entry.gear, nameGear ),
                } )}
                {won && " ✓"}
              </Text>
            );
          } )}
        </View>
      )}
    </View>
  );
};

const buildPairs = ( observations: Iterable<RealmObservation>, seed: number ): Pair[] => {
  const byTaxon = new Map<number, Entry[]>( );
  Array.from( observations ).forEach( observation => {
    const { taxon } = observation;
    if ( !taxon?.id || ( taxon.rank_level ?? 0 ) > 10 ) return;
    // Only the first photo represents the observation
    const obsPhoto = observation.observationPhotos?.[0];
    if ( !obsPhoto?.cameraInfo || !obsPhoto.photo?.isValid( ) ) return;
    let info: PhotoCameraInfo;
    try {
      info = JSON.parse( obsPhoto.cameraInfo );
    } catch {
      return;
    }
    const entries = byTaxon.get( taxon.id ) ?? [];
    entries.push( {
      uuid: observation.uuid,
      photoUuid: obsPhoto.uuid,
      gear: gearLabel( info ),
      taxonId: taxon.id,
      taxonName: taxon.preferred_common_name || taxon.name,
      uri: Photo.displayLocalOrRemoteOriginalPhoto( obsPhoto.photo ),
      info,
      values: Object.fromEntries( SETTINGS.map( s => [s, parse( s, info[s] )] ) ),
    } );
    byTaxon.set( taxon.id, entries );
  } );
  const pairs: Pair[] = [];
  byTaxon.forEach( entries => {
    for ( let i = 0; i < entries.length; i += 1 ) {
      for ( let j = i + 1; j < entries.length; j += 1 ) {
        const a = entries[i];
        const b = entries[j];
        if ( differs( a.info.camera, b.info.camera ) || differs( a.info.lens, b.info.lens ) ) {
          const score = compare( a, b );
          if ( score !== null ) {
            const flip = Math.sin( seed + a.taxonId + i * 12.9898 + j * 78.233 ) > 0;
            pairs.push( {
              key: `${a.taxonId}-${i}-${j}`,
              a: flip
                ? b
                : a,
              b: flip
                ? a
                : b,
              score,
            } );
          }
        }
      }
    }
  } );
  return pairs.sort( ( x, y ) => x.score - y.score );
};

// What buildPairs reads. Any other change to an observation leaves the pairs as
// they are.
const PAIR_KEY_PATHS = [
  "taxon",
  "observationPhotos.uuid",
  "observationPhotos.cameraInfo",
  "observationPhotos.photo.url",
  "observationPhotos.photo.localFilePath",
];
// Backfilled camera settings are saved in batches, each a change
const REBUILD_DELAY_MS = 500;
const NO_OBSERVATIONS: RealmObservation[] = [];
const NO_PAIRS: Pair[] = [];

// The pairs, or null until they're built. Going through every observation took
// most of a second with 10,000 of them, so the screen is shown first.
const useCameraPairs = ( ): Pair[] | null => {
  const observations = useQuery<RealmObservation>( {
    type: "Observation",
    keyPaths: PAIR_KEY_PATHS,
  } );
  // Per-session seed so left/right is random but stable across re-renders
  const [seed] = useState( ( ) => Math.random( ) * 1000 );
  const [pairs, setPairs] = useState<Pair[] | null>( null );
  const isBuilt = pairs !== null;
  const isBuiltRef = useRef( false );
  useEffect( ( ) => {
    const timer = setTimeout( ( ) => {
      isBuiltRef.current = true;
      setPairs( buildPairs( observations, seed ) );
    }, isBuiltRef.current
      ? REBUILD_DELAY_MS
      : 0 );
    return ( ) => clearTimeout( timer );
  }, [observations, seed] );
  // This goes through every observation too
  useBackfillCameraInfo( isBuilt
    ? observations
    : NO_OBSERVATIONS );
  return pairs;
};

// Pairs of the user's photos of the same species taken with a different
// camera or lens at a similar distance, for comparing gear like-for-like.
const CameraPairs = ( ) => {
  const { t } = useTranslation( );
  const navigation = useNavigation( );
  const builtPairs = useCameraPairs( );
  const allPairs = builtPairs ?? NO_PAIRS;
  const [toleranceText, setToleranceText] = useState( ( ) => {
    const saved = zustandStorage.getItem( TOLERANCE_KEY );
    return typeof saved === "string"
      ? saved
      : "20";
  } );
  const changeTolerance = useCallback( ( text: string ) => {
    setToleranceText( text );
    zustandStorage.setItem( TOLERANCE_KEY, text );
  }, [] );
  const tolerance = ( parseFloat( toleranceText ) || 0 ) / 100;
  // Gear combination picked by tapping its preference bar
  const [gearFilter, setGearFilter] = useState<string | null>( null );
  const { nameGear } = useGearNicknames( );

  const open = ( uuid: string ) => navigation.navigate( "ObsDetails", { uuid } );

  const [votes, setVotes] = useState<Votes>( loadVotes );
  // Votes as of the last time the screen gained focus. Snapshotting keeps the
  // list from reshuffling under the user while they vote; on return, the pairs
  // most worth voting on move to the top.
  const [orderingVotes, setOrderingVotes] = useState( votes );
  useFocusEffect( useCallback( ( ) => {
    setOrderingVotes( loadVotes( ) );
    return saveNow;
  }, [] ) );
  useEffect( ( ) => {
    // iOS goes inactive first, so this is saved before the iCloud backup reads
    // it on backgrounding
    const subscription = AppState.addEventListener( "change", state => {
      if ( state !== "active" ) saveNow( );
    } );
    return ( ) => subscription.remove( );
  }, [] );

  // Closest distance first within what orderCameraPairs leaves tied
  const pairs = useMemo( ( ) => orderCameraPairs(
    allPairs,
    allPairs.filter( pair => pair.score <= tolerance ),
    pair => voteResult( pair, orderingVotes ),
  ), [allPairs, tolerance, orderingVotes] );

  const castVote = useCallback( ( pair: Pair, winner: string | "same" ) => {
    setVotes( current => {
      const key = voteKey( pair );
      const next = { ...current };
      if ( next[key]?.winner === winner ) {
        // Tapping the selected choice again clears it
        delete next[key];
      } else {
        next[key] = { winner };
      }
      saveSoon( VOTES_KEY, next );
      return next;
    } );
  }, [] );

  const breakdown = useMemo( ( ) => {
    const rows = new Map<string, BreakdownRow>( );
    // Every pair in the list, so the bars add up to the pairs shown below and
    // follow the distance tolerance; a combination with no votes yet still
    // gets a bar of all undecided
    pairs.forEach( pair => {
      if ( pair.a.gear === pair.b.gear ) return;
      const winner = votes[voteKey( pair )]?.winner;
      const [first, second] = [pair.a.gear, pair.b.gear].sort( );
      const key = gearKey( pair );
      const row = rows.get( key ) ?? {
        key, first, second, firstWins: 0, secondWins: 0, same: 0, undecided: 0, comparisons: [],
      };
      if ( winner === "same" ) row.same += 1;
      else if ( winner === first ) row.firstWins += 1;
      else if ( winner === second ) row.secondWins += 1;
      else row.undecided += 1;
      if ( winner === first || winner === second ) {
        const [firstEntry, secondEntry] = pair.a.gear === first
          ? [pair.a, pair.b]
          : [pair.b, pair.a];
        row.comparisons.push( {
          firstPhoto: firstEntry.photoUuid,
          secondPhoto: secondEntry.photoUuid,
          winner: winner === first
            ? "first"
            : "second",
        } );
      }
      rows.set( key, row );
    } );
    const total = ( row: BreakdownRow ) => (
      row.firstWins + row.secondWins + row.same + row.undecided
    );
    // The winning gear always goes on the right
    return [...rows.values( )]
      .map( row => ( {
        ...row,
        pValue: row.comparisons.length > 0
          ? pValueFor( row )
          : null,
      } ) )
      .map( row => ( row.firstWins > row.secondWins
        ? {
          ...row,
          first: row.second,
          second: row.first,
          firstWins: row.secondWins,
          secondWins: row.firstWins,
        }
        : row ) )
      .sort( ( x, y ) => total( y ) - total( x ) );
  }, [pairs, votes] );

  // Ignore a filter whose bar went away when the tolerance left none of its
  // pairs, so the list can't get stuck filtered with nothing to tap
  const activeFilter = gearFilter
    && breakdown.some( row => row.key === gearFilter )
    ? gearFilter
    : null;
  const shownPairs = useMemo( ( ) => ( activeFilter
    ? pairs.filter( pair => gearKey( pair ) === activeFilter )
    : pairs ), [pairs, activeFilter] );

  if ( !builtPairs ) {
    return (
      <View className="flex-1 items-center justify-center bg-white">
        <ActivityIndicator size={50} testID="CameraPairs.loading" />
      </View>
    );
  }

  return (
    <FlatList
      className="bg-white"
      contentContainerClassName="py-4 pb-20"
      data={shownPairs}
      keyExtractor={pair => pair.key}
      extraData={votes}
      // About a screenful. Each is a pair of zoomable photos.
      initialNumToRender={4}
      // A screenful past either edge. The default of ten had about 30 photos,
      // 2.5 MB each, downloading ahead: 483 MB in a 10-minute visit (Jan 1).
      windowSize={3}
      ListHeaderComponent={(
        <View className="mb-4 px-4">
          {breakdown.length > 0 && (
            <View className="mb-4">
              <Text className="font-bold mb-2">{t( "Your-preferences" )}</Text>
              {breakdown.map( row => {
                const { key } = row;
                const selected = activeFilter === key;
                const first = nicknamedGear( row.first, nameGear );
                const second = nicknamedGear( row.second, nameGear );
                let pValueText: string | null = null;
                if ( row.pValue !== null ) {
                  pValueText = row.pValue < 0.001
                    ? t( "p-value-below-0-001" )
                    : t( "p-value", { value: formatPValue( row.pValue ) } );
                }
                // Each gear is labeled once, under its own half of the bar, in the
                // color of its segment.
                // Tapping a bar shows only that combination's pairs; tapping
                // it again shows all pairs.
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={[t( "X-vs-Y", { first, second } ), pValueText]
                      .filter( Boolean ).join( ", " )}
                    accessibilityHint={selected
                      ? t( "Shows-all-pairs" )
                      : t( "Shows-only-pairs-with-this-gear" )}
                    onPress={( ) => setGearFilter( selected
                      ? null
                      : key )}
                    className={`mb-3 ${activeFilter && !selected
                      ? "opacity-40"
                      : ""}`}
                  >
                    <View className="flex-row min-h-6 rounded overflow-hidden bg-lightGray">
                      <BarSegment count={row.firstWins} color={FIRST_COLOR} />
                      <BarSegment count={row.same} color={SAME_COLOR} darkText />
                      <BarSegment count={row.undecided} color={UNDECIDED_COLOR} darkText />
                      <BarSegment count={row.secondWins} color={SECOND_COLOR} />
                    </View>
                    <View className="flex-row mt-1">
                      <Text
                        className="flex-1 pr-2 text-xs font-bold"
                        style={{ color: FIRST_COLOR }}
                      >
                        {first}
                      </Text>
                      {pValueText && (
                        <Text className="text-xs">{pValueText}</Text>
                      )}
                      <Text
                        className="flex-1 pl-2 text-xs font-bold text-right"
                        style={{ color: SECOND_COLOR }}
                      >
                        {second}
                      </Text>
                    </View>
                  </Pressable>
                );
              } )}
            </View>
          )}
          <Text className="text-sm mb-2">
            {t( "Camera-pairs-explanation" )}
          </Text>
          <View className="flex-row items-center">
            <TextInput
              className="border border-lightGray rounded px-2 py-1 w-20"
              keyboardType="decimal-pad"
              value={toleranceText}
              onChangeText={changeTolerance}
              accessibilityLabel={t( "Max-distance-difference-percent" )}
            />
            <Text className="ml-1">{t( "Percent-sign" )}</Text>
          </View>
          <Text className="text-xs mt-2">
            {t( "X-pairs", { count: shownPairs.length } )}
          </Text>
        </View>
      )}
      ListEmptyComponent={(
        <Text className="text-center mt-10">
          {t( "No-matching-camera-pairs" )}
        </Text>
      )}
      renderItem={( { item } ) => (
        <PairItem
          pair={item}
          vote={votes[voteKey( item )]}
          onOpen={open}
          onVote={castVote}
          nameGear={nameGear}
        />
      )}
    />
  );
};

export default CameraPairs;
