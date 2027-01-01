import { useNavigation } from "@react-navigation/native";
import { OBSERVATIONS_TAB } from "appConstants/tabs";
import HotspotSettingsSheet
  from "components/Explore/components/HotspotSettingsSheet";
import {
  ActivityIndicator,
  Body2,
  Body3,
  Body4,
  INatIcon,
  INatIconButton,
} from "components/SharedComponents";
import Map from "components/SharedComponents/Map/Map";
import { TextInput, View } from "components/styledComponents";
import { useStackHost } from "navigation/StackHostContext";
import type { TabStackScreenProps } from "navigation/types";
import type { ExploreState } from "providers/ExploreContext";
import { EXPLORE_PLACE_MODE } from "providers/ExploreContext";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  Linking,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
} from "react-native";
import type { RenderItemParams } from "react-native-draggable-flatlist";
import DraggableFlatList, { ScaleDecorator } from "react-native-draggable-flatlist";
import type MapView from "react-native-maps";
import type { LatLng, Region } from "react-native-maps";
import { Marker, Polyline } from "react-native-maps";
import type { ICarouselInstance } from "react-native-reanimated-carousel";
import Carousel from "react-native-reanimated-carousel";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import fetchAccurateUserLocation from "sharedHelpers/fetchAccurateUserLocation";
import { distanceInKm, EARTH_RADIUS_KM } from "sharedHelpers/geoDistance";
import { getLatestTrackedLocation } from "sharedHelpers/locationHistoryTracker";
import { log } from "sharedHelpers/logger";
import { useTranslation } from "sharedHooks";
import useActiveTabPress from "sharedHooks/useActiveTabPress";
import type { HotspotStop } from "stores/createLayoutSlice";
import useStore, { zustandStorage } from "stores/useStore";
import colors from "styles/tailwindColors";

import type {
  Hotspot, HotspotObservation, HotspotSpecies, RoutePoint,
} from "./hooks/useRouteHotspots";
import {
  fetchOSRMRoute,
  findBestInsertion,
  hotspotObservationParams,
  useRouteHotspots,
} from "./hooks/useRouteHotspots";
import HotspotListItem, { hotspotCardRows, hotspotPinColor } from "./HotspotListItem";
import type { PlaceResult } from "./placeSearch";
import { searchPlaces } from "./placeSearch";

const logger = log.extend( "WildlifeHotspotsScreen" );

// Synthetic place_id marking the "current location" row in the dropdown, which
// resolves to the device location rather than a searched address.
const CURRENT_LOCATION_PLACE_ID = -1;
// Most rows the address dropdown shows, since it doesn't scroll
const MAX_SUGGESTIONS = 10;
// Current location is snapped to a grid this fine, so GPS drift doesn't change
// the route's requests and they keep coming from the cache, offline too
const CURRENT_LOCATION_GRID_KM = 0.1;
const KM_PER_DEG_LAT = ( EARTH_RADIUS_KM * Math.PI ) / 180;

function roundToGrid( { latitude, longitude }: LatLng ): LatLng {
  const latStep = CURRENT_LOCATION_GRID_KM / KM_PER_DEG_LAT;
  const lat = Math.round( latitude / latStep ) * latStep;
  // Longitude steps are widened by the rounded latitude, so they stay about
  // the same distance apart and every point in a cell rounds the same way
  const cosLat = Math.max( Math.cos( ( lat * Math.PI ) / 180 ), 0.01 );
  const lngStep = latStep / cosLat;
  return {
    latitude: lat,
    longitude: Math.round( longitude / lngStep ) * lngStep,
  };
}

const samePoint = ( a: LatLng | null, b: LatLng ) => !!a
  && a.latitude === b.latitude
  && a.longitude === b.longitude;
// Used only when there's no route to frame
const INITIAL_REGION: Region = {
  latitude: 25,
  longitude: -40,
  latitudeDelta: 80,
  longitudeDelta: 100,
};
// Smallest span to frame, so a single point isn't zoomed in all the way
const MIN_REGION_DELTA = 0.05;

// A region with margin around the given points, or null if there are none
function regionAround( points: LatLng[] ): Region | null {
  if ( points.length === 0 ) return null;
  const lats = points.map( p => p.latitude );
  const lngs = points.map( p => p.longitude );
  const minLat = Math.min( ...lats );
  const maxLat = Math.max( ...lats );
  const minLng = Math.min( ...lngs );
  const maxLng = Math.max( ...lngs );
  return {
    latitude: ( minLat + maxLat ) / 2,
    longitude: ( minLng + maxLng ) / 2,
    latitudeDelta: Math.min( Math.max( ( maxLat - minLat ) * 1.4, MIN_REGION_DELTA ), 89 ),
    longitudeDelta: Math.min( Math.max( ( maxLng - minLng ) * 1.4, MIN_REGION_DELTA ), 179 ),
  };
}

function toMapCoord( pt: RoutePoint ): LatLng {
  return { latitude: pt.latitude, longitude: pt.longitude };
}

type Stop = HotspotStop;

function isAtPoint( hotspot: Hotspot, point: LatLng ): boolean {
  return hotspot.centerLatitude === point.latitude
    && hotspot.centerLongitude === point.longitude;
}

// The hotspots that are stops on the route, each placed at its stop. Adding a
// stop searches again along the new route, which can group the observations
// slightly differently, so a stop without a hotspot exactly at its point takes
// the closest one within a hotspot's radius. Otherwise the hotspot would show
// both its stop's letter and a number beside it.
function placeHotspotsAtStops(
  hotspots: Hotspot[],
  stops: Stop[],
  radiusKm: number,
): Hotspot[] {
  const pointByHotspotId: Record<string, LatLng> = {};
  const unmatched: { center: LatLng; point: LatLng }[] = [];
  stops.forEach( ( { fromHotspot, point, hotspotCenter } ) => {
    if ( !fromHotspot || !point ) return;
    const exact = hotspots.find( h => isAtPoint( h, point ) );
    if ( exact ) {
      pointByHotspotId[exact.id] = point;
    } else {
      unmatched.push( { center: hotspotCenter ?? point, point } );
    }
  } );
  const matchedStops = new Set<LatLng>( );
  unmatched
    .flatMap( ( { center, point } ) => hotspots.map( ( { id, area } ) => ( {
      id,
      point,
      km: distanceInKm( center.latitude, center.longitude, area.lat, area.lng ),
    } ) ) )
    .filter( ( { km } ) => km <= radiusKm )
    .sort( ( a, b ) => a.km - b.km )
    .forEach( ( { id, point } ) => {
      if ( pointByHotspotId[id] || matchedStops.has( point ) ) return;
      pointByHotspotId[id] = point;
      matchedStops.add( point );
    } );
  return hotspots.map( hotspot => {
    const point = pointByHotspotId[hotspot.id];
    return point
      ? { ...hotspot, centerLatitude: point.latitude, centerLongitude: point.longitude }
      : hotspot;
  } );
}

// A tap can be reported along with the end of a short drag. Marker taps this
// soon after a drag are ignored, so they don't deselect the dragged hotspot.
const TAP_AFTER_DRAG_MS = 500;

// Stops added from a hotspot are lettered in route order: A to Z, then AA, AB…
function stopLetter( index: number ): string {
  const letter = String.fromCharCode( 65 + ( index % 26 ) );
  return index < 26
    ? letter
    : stopLetter( Math.floor( index / 26 ) - 1 ) + letter;
}

let stopIdCounter = 0;
function makeStopId(): string {
  stopIdCounter += 1;
  return `stop-${Date.now()}-${stopIdCounter}`;
}

function stopDotColor( index: number, count: number ): string {
  if ( index === 0 ) return colors.warningYellow;
  if ( index === count - 1 ) return colors.inatGreen;
  return colors.blue;
}

function stopPlaceholder(
  index: number,
  count: number,
  t: ( key: string ) => string,
): string {
  if ( index === 0 ) return t( "Start-location" );
  if ( index === count - 1 ) return t( "End-location" );
  return t( "Add-stop" );
}

interface AddressInputProps {
  placeholder: string;
  value: string;
  onChangeText: ( text: string ) => void;
  onSuggestionsChange: ( suggestions: PlaceResult[] ) => void;
  confirmed: boolean;
  dotColor: string;
  nearbyLatLng?: LatLng;
  onEmptyBlur?: () => void;
  // Shown in the dropdown before the user types (recent addresses + current
  // location), so the field can be filled without searching.
  presetSuggestions: PlaceResult[];
  // Previously entered addresses, most-recent first; those containing the typed
  // text are listed ahead of search results.
  addressHistory: PlaceResult[];
}

// Suggestions are reported up to the parent, which renders the dropdown as a
// sibling of the draggable stop list so it isn't clipped by the list's ScrollView.
const AddressInput = ( {
  placeholder,
  value,
  onChangeText,
  onSuggestionsChange,
  confirmed,
  dotColor,
  nearbyLatLng,
  onEmptyBlur,
  presetSuggestions,
  addressHistory,
}: AddressInputProps ) => {
  const [searching, setSearching] = useState( false );
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>( null );
  // Guards against a stale, slow-to-resolve search (from earlier text, or from
  // before this field lost focus) clobbering the currently relevant suggestions.
  const requestIdRef = useRef( 0 );

  const handleChange = useCallback( ( text: string ) => {
    onChangeText( text );
    if ( debounceRef.current ) clearTimeout( debounceRef.current );
    requestIdRef.current += 1;
    const requestId = requestIdRef.current;
    const query = text.trim();
    // Before anything is typed, offer recent addresses and current location.
    if ( query.length === 0 ) {
      onSuggestionsChange( presetSuggestions );
      return;
    }
    const lowerQuery = query.toLowerCase();
    const historyMatches = addressHistory
      .filter( a => a.display_name.toLowerCase().includes( lowerQuery ) );
    onSuggestionsChange( historyMatches );
    if ( query.length < 3 ) return;
    debounceRef.current = setTimeout( async () => {
      setSearching( true );
      const results = await searchPlaces( query, nearbyLatLng );
      setSearching( false );
      if ( requestIdRef.current !== requestId ) return;
      const matchedNames = new Set( historyMatches.map( a => a.display_name ) );
      onSuggestionsChange( [
        ...historyMatches,
        ...results.filter( r => !matchedNames.has( r.display_name ) ),
      ] );
    }, 200 );
  }, [
    onChangeText,
    nearbyLatLng,
    onSuggestionsChange,
    presetSuggestions,
    addressHistory,
  ] );

  const handleClear = useCallback( () => {
    handleChange( "" );
  }, [handleChange] );

  const handleBlur = useCallback( () => {
    requestIdRef.current += 1;
    if ( value.trim().length === 0 ) onEmptyBlur?.();
  }, [value, onEmptyBlur] );

  return (
    <View className="flex-1">
      <TouchableOpacity
        accessibilityRole="button"
        activeOpacity={1}
        onPress={handleClear}
        className="flex-row items-center border border-lightGray rounded-lg px-3 py-0.5"
      >
        <View
          className="w-4 h-4 rounded-full mr-2 items-center justify-center"
          style={{ backgroundColor: dotColor }}
        >
          <INatIcon name="location" size={8} color="white" />
        </View>
        <TextInput
          accessibilityLabel={placeholder}
          // Always one line: a fixed height just tall enough for the text, no
          // vertical padding, and long addresses scroll horizontally instead
          // of wrapping.
          className="flex-1 h-6 py-0 text-sm text-darkGray"
          multiline={false}
          numberOfLines={1}
          textAlignVertical="center"
          placeholder={placeholder}
          value={value}
          onChangeText={handleChange}
          onFocus={handleClear}
          onBlur={handleBlur}
          autoCorrect={false}
          autoCapitalize="none"
          editable
        />
        {searching && <ActivityIndicator size={16} />}
        {confirmed && !searching && (
          <INatIcon name="checkmark" size={16} color={colors.inatGreen} />
        )}
      </TouchableOpacity>
    </View>
  );
};

// Shown as the Hotspots view inside Explore, which supplies the safe area
interface Props {
  filterParams?: Record<string, unknown>;
  // Explore filters the observation-count links carry over, with the location
  // replaced by the hotspot
  exploreV2State?: ExploreState;
  // Called with the region the map shows, once it shows more than the default
  // one, and again whenever this callback changes
  onViewportChange?: ( _region: Region ) => void;
}

// Used only until the hidden measurement view below reports the real height.
const FALLBACK_HOTSPOT_CARD_HEIGHT = 200;
// Room for the panel's top border.
const HOTSPOT_CARD_HEIGHT_BUFFER = 1;

const styles = StyleSheet.create( {
  stopInputsContainer: {
    zIndex: 10,
  },
  hiddenHotspotMeasure: {
    position: "absolute",
    opacity: 0,
  },
} );

interface HotspotPinProps {
  label: string;
  selected?: boolean;
}

// The marker's tap area is its view's bounds, so the small circle sits in a
// transparent 44pt square; a tap just off the circle would otherwise land on
// the map and do nothing. collapsable keeps the wrapper from being flattened
// away.
const HotspotPin = ( { label, selected = false }: HotspotPinProps ) => (
  <View collapsable={false} className="w-11 h-11 items-center justify-center">
    <View
      className="w-6 h-6 rounded-full items-center justify-center border border-white"
      style={{
        backgroundColor: hotspotPinColor( selected ),
      }}
    >
      <Body4 className="text-white font-bold">{label}</Body4>
    </View>
  </View>
);

const WildlifeHotspotsScreen = ( {
  filterParams: filterParamsProp, exploreV2State, onViewportChange,
}: Props ) => {
  const { t } = useTranslation();
  const navigation = useNavigation<TabStackScreenProps<"Explore">["navigation"]>();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { hasBottomTabBar } = useStackHost();
  // The bottom tab bar already pads the home indicator, so adding the inset
  // again here would just show as an empty grey bar below the hotspot card.
  const bottomInset = hasBottomTabBar
    ? 0
    : insets.bottom;
  const mapRef = useRef<MapView>( null );
  // fitToCoordinates is dropped if called before the map is ready, which
  // would leave it on the initial region
  const [mapReady, setMapReady] = useState( false );
  const carouselRef = useRef<ICarouselInstance>( null );
  // Index the carousel was scrolled to programmatically (by tapping a map
  // marker), so the resulting snap doesn't redo the selection work.
  const programmaticScrollIndexRef = useRef<number | null>( null );
  // Memoized on content so the reference is stable across renders (the
  // embedded Explore view passes a new object every render). It's a dependency
  // of the effect below that resets the selection, so a new reference each
  // render would loop ("Maximum update depth exceeded").
  const rawFilterParams = filterParamsProp;
  const filterParamsKey = JSON.stringify( rawFilterParams ?? {} );
  const filterParams = useMemo(
    () => rawFilterParams ?? {},
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterParamsKey],
  );
  const isHeatmapShown = useStore( state => state.layout.isHotspotHeatmapShown );
  const heatmapParams = useMemo(
    () => hotspotObservationParams( filterParams ),
    [filterParams],
  );

  // The route's stops are kept across visits, so the screen reopens on the
  // route the user left.
  const [stops, setStops] = useState<Stop[]>( () => {
    const saved = useStore.getState( ).layout.hotspotStops;
    return saved && saved.length >= 2
      ? saved
      : [
        { id: makeStopId(), text: "", point: null },
        { id: makeStopId(), text: "", point: null },
      ];
  } );
  const setSavedStops = useStore( state => state.layout.setHotspotStops );
  useEffect( () => {
    setSavedStops( stops );
  }, [stops, setSavedStops] );
  const [userLocation, setUserLocation] = useState<LatLng | null>( null );
  const [selectedHotspotId, setSelectedHotspotId] = useState<string | null>( null );
  // The selection is kept across visits, so coming back (e.g. from a hotspot
  // opened in Explore) reselects the hotspot the user left on
  const setSavedSelectedHotspotId = useStore( state => state.layout.setHotspotSelectedId );
  const selectionRestoredRef = useRef( false );
  useEffect( () => {
    // Not until the saved selection has been restored, or the initial null
    // would overwrite it
    if ( !selectionRestoredRef.current ) return;
    setSavedSelectedHotspotId( selectedHotspotId );
  }, [selectedHotspotId, setSavedSelectedHotspotId] );
  const [hotspotRouteCoords, setHotspotRouteCoords] = useState<RoutePoint[]>( [] );
  const [hotspotRouteDurationSec, setHotspotRouteDurationSec] = useState<number | null>( null );
  const [hotspotRouteLoading, setHotspotRouteLoading] = useState( false );
  // Identifies the latest hotspot route request, so one that answers after the
  // selection has changed is ignored
  const hotspotRouteRequestRef = useRef( 0 );
  const clearHotspotRoute = useCallback( () => {
    hotspotRouteRequestRef.current += 1;
    setHotspotRouteCoords( [] );
    setHotspotRouteDurationSec( null );
    setHotspotRouteLoading( false );
  }, [] );
  const [activeSuggestions, setActiveSuggestions] = useState<{
    stopId: string;
    suggestions: PlaceResult[];
  } | null>( null );
  const [hotspotCardHeight, setHotspotCardHeight] = useState<number | null>( null );
  // Starts expanded until every stop has a location (a new route has no
  // destination yet); otherwise collapses only after an explicit action.
  const [stopsExpanded, setStopsExpanded] = useState( () => !stops.every( s => s.point ) );
  const [showSettingsSheet, setShowSettingsSheet] = useState( false );
  // Stops the user has focused or typed in, which the late-arriving initial
  // location fix must not overwrite.
  // Restored stops count as edited unless empty or following current location.
  const [initialEditedStopIds] = useState( () => new Set( stops
    .filter( s => s.text && s.text !== t( "Current-location" ) )
    .map( s => s.id ) ) );
  const editedStopIdsRef = useRef( initialEditedStopIds );
  // Open on the saved route's stops, which bound where its hotspots will be,
  // until the hotspots load and the map fits to them
  const [initialRegion] = useState( () => regionAround(
    stops.flatMap( s => ( s.point
      ? [{ latitude: s.point.latitude, longitude: s.point.longitude }]
      : [] ) ),
  ) || INITIAL_REGION );
  const viewportRef = useRef<Region | null>( initialRegion === INITIAL_REGION
    ? null
    : initialRegion );
  const handleViewportChange = useCallback( ( region: Region ) => {
    viewportRef.current = region;
    onViewportChange?.( region );
  }, [onViewportChange] );
  useEffect( () => {
    if ( viewportRef.current ) onViewportChange?.( viewportRef.current );
  }, [onViewportChange] );

  const addressHistory = useStore( state => state.layout.hotspotAddressHistory );
  const addHotspotAddress = useStore( state => state.layout.addHotspotAddress );

  // Rows shown in the dropdown before the user types: current location first,
  // then the most recent addresses.
  const presetSuggestions: PlaceResult[] = useMemo( () => [
    ...( userLocation
      ? [{
        place_id: CURRENT_LOCATION_PLACE_ID,
        display_name: t( "Current-location" ),
        lat: String( userLocation.latitude ),
        lon: String( userLocation.longitude ),
      }]
      : [] ),
    ...addressHistory,
  ], [userLocation, addressHistory, t] );

  const confirmedStopPoints = stops
    .filter( s => s.point )
    .map( s => ( {
      latitude: ( s.point as LatLng ).latitude,
      longitude: ( s.point as LatLng ).longitude,
    } ) );

  const routeReady = confirmedStopPoints.length === stops.length && stops.length >= 2;
  const {
    hotspots: foundHotspots, notice, routeCoords, routeDurationSec, loading, error, refetch,
  } = useRouteHotspots(
    routeReady
      ? confirmedStopPoints
      : null,
    filterParams,
  );
  const clusterRadiusKm = useStore(
    state => state.layout.hotspotSettings.hotspotClusterRadiusKm,
  );
  // Hotspots the user has dragged are where they were dropped, and those on the
  // route are at their stops
  const movedHotspots = useStore( state => state.layout.movedHotspots );
  const moveHotspot = useStore( state => state.layout.moveHotspot );
  const placedHotspots = useMemo( () => placeHotspotsAtStops( foundHotspots.map( hotspot => {
    const moved = movedHotspots[hotspot.id];
    return moved
      ? { ...hotspot, centerLatitude: moved.latitude, centerLongitude: moved.longitude }
      : hotspot;
  } ), stops, clusterRadiusKm ), [foundHotspots, movedHotspots, stops, clusterRadiusKm] );

  const hotspotStops = useMemo(
    () => stops
      .filter( s => s.fromHotspot && s.point )
      .map( ( stop, index ) => ( { stop, letter: stopLetter( index ) } ) ),
    [stops],
  );
  const letterForStop = useCallback(
    ( stop: Stop ) => hotspotStops.find( s => s.stop.id === stop.id )?.letter,
    [hotspotStops],
  );
  const letterForHotspot = useCallback(
    ( hotspot: Hotspot ) => hotspotStops
      .find( ( { stop } ) => !!stop.point && isAtPoint( hotspot, stop.point ) )?.letter,
    [hotspotStops],
  );
  // In the order their cards are swiped through: those on the route by letter,
  // then the rest by rank
  const hotspots = useMemo( () => {
    const onRoute = hotspotStops.flatMap( ( { letter } ) => placedHotspots
      .filter( h => letterForHotspot( h ) === letter ) );
    return [...onRoute, ...placedHotspots.filter( h => !letterForHotspot( h ) )];
  }, [placedHotspots, hotspotStops, letterForHotspot] );
  // Hotspot 1, or the first on the route if they're all on it
  const firstHotspotIndex = Math.max( 0, hotspots.findIndex( h => !letterForHotspot( h ) ) );

  useEffect( () => {
    const initializeLocation = async () => {
      // A recent tracked fix is available instantly; a fresh accurate fix can
      // take seconds
      const tracked = await getLatestTrackedLocation();
      const loc = tracked ?? await fetchAccurateUserLocation();
      if ( !loc ) {
        logger.info( "hotspot_start_location {\"fix\":false}" );
      }
      if ( loc ) {
        const latLng = roundToGrid( loc );
        setUserLocation( latLng );
        // A restored "Current location" start that moves to another grid
        // cell makes every request of the search new, so offline none of
        // them can come from the HTTP cache. Only how far, never where.
        const restored = useStore.getState( ).layout.hotspotStops
          ?.find( s => s.text === t( "Current-location" ) && s.point );
        if ( restored?.point ) {
          const movedKm = distanceInKm(
            restored.point.latitude,
            restored.point.longitude,
            latLng.latitude,
            latLng.longitude,
          );
          logger.info( `hotspot_start_location ${JSON.stringify( {
            fix: true,
            source: tracked
              ? "tracked"
              : "fresh",
            moved: !samePoint( restored.point, latLng ),
            movedKm: Math.round( movedKm * 10 ) / 10,
          } )}` );
        }
        setStops( prev => {
          let changed = false;
          const next = prev.map( s => {
            if ( editedStopIdsRef.current.has( s.id ) ) return s;
            // A restored stop still in the same grid cell is left alone, so
            // the route isn't searched again
            if ( s.text === t( "Current-location" ) && samePoint( s.point, latLng ) ) return s;
            changed = true;
            return { ...s, point: latLng, text: t( "Current-location" ) };
          } );
          return changed
            ? next
            : prev;
        } );
      }
    };
    initializeLocation();
  }, [t] );

  // The viewport only moves on its own when the set of waypoints or hotspots
  // changes, not when the same route is refetched or a hotspot is selected.
  // It waits until the search finishes, so it moves once, to the route and its
  // hotspots together, rather than to the route first and again for hotspots.
  const fittedWaypointsKeyRef = useRef<string | null>( null );
  useEffect( () => {
    if ( !mapReady || loading || routeCoords.length === 0 || !mapRef.current ) return;
    const waypointsKey = JSON.stringify( [confirmedStopPoints, hotspots.map( h => h.id )] );
    if ( fittedWaypointsKeyRef.current === waypointsKey ) return;
    fittedWaypointsKeyRef.current = waypointsKey;
    mapRef.current.fitToCoordinates( [
      ...routeCoords.map( toMapCoord ),
      ...hotspots.map( h => ( { latitude: h.centerLatitude, longitude: h.centerLongitude } ) ),
    ], {
      edgePadding: {
        top: 60, right: 40, bottom: 60, left: 40,
      },
      animated: true,
    } );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, loading, routeCoords, hotspots] );

  // When a newly selected hotspot's route arrives and part of it is off
  // screen, the viewport moves to show the whole route; otherwise it stays put.
  useEffect( () => {
    if ( hotspotRouteCoords.length < 2 || !mapRef.current ) return;
    const map = mapRef.current;
    const coords = hotspotRouteCoords.map( toMapCoord );
    map.getMapBoundaries( ).then( ( { northEast, southWest } ) => {
      // The visible region crosses the antimeridian when west is east of east
      const wraps = southWest.longitude > northEast.longitude;
      const isVisible = ( { latitude, longitude }: LatLng ) => latitude <= northEast.latitude
        && latitude >= southWest.latitude
        && ( wraps
          ? longitude >= southWest.longitude || longitude <= northEast.longitude
          : longitude >= southWest.longitude && longitude <= northEast.longitude );
      if ( coords.every( isVisible ) ) return;
      map.fitToCoordinates( coords, {
        edgePadding: {
          top: 60, right: 40, bottom: 60, left: 40,
        },
        animated: true,
      } );
    } ).catch( ( ) => {
      // Without the current bounds, leave the viewport alone
    } );
  }, [hotspotRouteCoords] );

  const handleStopTextChange = useCallback( ( id: string, text: string ) => {
    editedStopIdsRef.current.add( id );
    setStops( prev => prev.map( s => ( s.id === id
      ? {
        ...s, text, point: null, fromHotspot: false,
      }
      : s ) ) );
  }, [] );

  const handleSelectStopSuggestion = useCallback( ( id: string, result: PlaceResult ) => {
    setActiveSuggestions( null );
    Keyboard.dismiss();
    // Every suggestion — searched, recent, or current location — carries its
    // own coordinates, so the stop is confirmed as soon as it's picked.
    const point: LatLng | null = result.lat && result.lon
      ? { latitude: parseFloat( result.lat ), longitude: parseFloat( result.lon ) }
      : null;
    const isCurrentLocation = result.place_id === CURRENT_LOCATION_PLACE_ID;
    // A new start makes a round trip of a route that ends at current location,
    // so the end follows the start.
    const endStop = stops[stops.length - 1];
    const endFollowsStart = !isCurrentLocation
      && point
      && stops.length > 1
      && stops[0].id === id
      && endStop.text === t( "Current-location" );
    if ( endFollowsStart ) editedStopIdsRef.current.add( endStop.id );
    const nextStops = stops.map( s => {
      if ( s.id === id || ( endFollowsStart && s.id === endStop.id ) ) {
        return { ...s, text: result.display_name, point };
      }
      return s;
    } );
    setStops( nextStops );
    if ( !point ) return;
    if ( nextStops.every( s => s.point ) ) setStopsExpanded( false );
    // Remember searched addresses (but not the synthetic current-location row)
    // so they can be offered again before typing next time.
    if ( !isCurrentLocation ) {
      addHotspotAddress( {
        place_id: result.place_id,
        display_name: result.display_name,
        lat: String( point.latitude ),
        lon: String( point.longitude ),
      } );
    }
  }, [stops, addHotspotAddress, t] );

  const handleStopSuggestionsChange = useCallback( (
    stopId: string,
    suggestions: PlaceResult[],
  ) => {
    setActiveSuggestions( prev => {
      if ( suggestions.length > 0 ) {
        return { stopId, suggestions: suggestions.slice( 0, MAX_SUGGESTIONS ) };
      }
      return prev?.stopId === stopId
        ? null
        : prev;
    } );
  }, [] );

  const handleStopEmptyBlur = useCallback( ( id: string ) => {
    if ( !userLocation ) return;
    setStops( prev => prev.map( s => ( s.id === id
      ? { ...s, text: t( "Current-location" ), point: userLocation }
      : s ) ) );
  }, [userLocation, t] );

  // With only two stops left, removing one resets it to current location
  // instead, so the route always keeps a start and an end.
  const handleRemoveStop = useCallback( ( id: string ) => {
    setStops( prev => ( prev.length > 2
      ? prev.filter( s => s.id !== id )
      : prev.map( s => ( s.id === id
        ? {
          ...s,
          text: userLocation
            ? t( "Current-location" )
            : "",
          point: userLocation,
          fromHotspot: false,
        }
        : s ) ) ) );
    setActiveSuggestions( null );
  }, [userLocation, t] );

  const handleAddStopAfter = useCallback( ( id: string ) => {
    setStops( prev => {
      const idx = prev.findIndex( s => s.id === id );
      if ( idx === -1 ) return prev;
      const newStop: Stop = { id: makeStopId(), text: "", point: null };
      return [...prev.slice( 0, idx + 1 ), newStop, ...prev.slice( idx + 1 )];
    } );
    setActiveSuggestions( null );
  }, [] );

  const handleReorderStops = useCallback( ( { data }: { data: Stop[] } ) => {
    setStops( data );
    setActiveSuggestions( null );
  }, [] );

  // Only on a change, not on mount, so a restored route keeps its saved
  // selection
  const lastSearchRef = useRef( { stops, filterParams } );
  useEffect( () => {
    const last = lastSearchRef.current;
    if ( last.stops === stops && last.filterParams === filterParams ) return;
    lastSearchRef.current = { stops, filterParams };
    if ( !routeReady ) return;
    // A different route or search has different hotspots
    selectionRestoredRef.current = true;
    setSavedSelectedHotspotId( null );
    setSelectedHotspotId( null );
    clearHotspotRoute();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stops, filterParams] );

  const selectHotspot = useCallback( async ( hotspot: Hotspot ) => {
    setSelectedHotspotId( hotspot.id );
    // The last hotspot's route goes right away, so it isn't left on the map if
    // this one's can't be fetched (e.g. offline)
    clearHotspotRoute();
    if ( confirmedStopPoints.length < 2 ) return;
    const requestId = hotspotRouteRequestRef.current;
    setHotspotRouteLoading( true );
    try {
      const via = { latitude: hotspot.centerLatitude, longitude: hotspot.centerLongitude };
      const insertIdx = findBestInsertion( confirmedStopPoints, via );
      const withVia = [
        ...confirmedStopPoints.slice( 0, insertIdx ),
        via,
        ...confirmedStopPoints.slice( insertIdx ),
      ];
      const { coords, durationSec } = await fetchOSRMRoute( withVia );
      if ( requestId !== hotspotRouteRequestRef.current ) return;
      setHotspotRouteCoords( coords );
      setHotspotRouteDurationSec( durationSec );
    } catch {
      // No route is shown for a hotspot whose route can't be fetched
    } finally {
      if ( requestId === hotspotRouteRequestRef.current ) setHotspotRouteLoading( false );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stops] );

  const handleHotspotPress = useCallback( ( hotspot: Hotspot ) => {
    if ( selectedHotspotId === hotspot.id ) {
      setSelectedHotspotId( null );
      clearHotspotRoute();
    } else {
      selectHotspot( hotspot );
    }
  }, [selectedHotspotId, selectHotspot, clearHotspotRoute] );

  // Each newly loaded set of hotspots opens with the hotspot selected before,
  // if it's still among them, or else hotspot 1. Keyed on the array the search
  // returned, so deselecting or moving one doesn't reselect.
  const handleHotspotPressRef = useRef( handleHotspotPress );
  handleHotspotPressRef.current = handleHotspotPress;
  const autoSelectedHotspotsRef = useRef<Hotspot[] | null>( null );
  useEffect( () => {
    if ( loading || hotspots.length === 0 ) return;
    if ( autoSelectedHotspotsRef.current === foundHotspots ) return;
    autoSelectedHotspotsRef.current = foundHotspots;
    const savedId = selectionRestoredRef.current
      ? selectedHotspotId
      : useStore.getState( ).layout.hotspotSelectedId;
    selectionRestoredRef.current = true;
    const target = hotspots.find( h => h.id === savedId ) ?? hotspots[firstHotspotIndex];
    // handleHotspotPress toggles, so it isn't called if it's already selected
    if ( selectedHotspotId === target.id ) return;
    handleHotspotPressRef.current( target );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, foundHotspots] );

  const handleAddHotspotToRoute = useCallback( ( hotspot: Hotspot ) => {
    if ( confirmedStopPoints.length < 2 ) return;
    const via = { latitude: hotspot.centerLatitude, longitude: hotspot.centerLongitude };
    const insertIdx = findBestInsertion( confirmedStopPoints, via );
    const newStop: Stop = {
      id: makeStopId(),
      text: t( "Hotspot" ),
      point: via,
      fromHotspot: true,
      hotspotCenter: { latitude: hotspot.area.lat, longitude: hotspot.area.lng },
    };
    setStops( prev => [...prev.slice( 0, insertIdx ), newStop, ...prev.slice( insertIdx )] );
    setSelectedHotspotId( null );
    clearHotspotRoute();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stops, t] );

  // What each hotspot's pin and card show: its stop's letter if it's on the
  // route, or else its rank among the hotspots that aren't
  const hotspotLabels = useMemo( () => {
    const offRoute = hotspots.filter( h => !letterForHotspot( h ) );
    return hotspots.map( h => letterForHotspot( h ) ?? String( offRoute.indexOf( h ) + 1 ) );
  }, [hotspots, letterForHotspot] );

  const handleHotspotSwipe = useCallback( ( index: number ) => {
    if ( programmaticScrollIndexRef.current === index ) {
      programmaticScrollIndexRef.current = null;
      return;
    }
    programmaticScrollIndexRef.current = null;
    const hotspot = hotspots[index];
    if ( hotspot && hotspot.id !== selectedHotspotId ) {
      handleHotspotPress( hotspot );
    }
  }, [hotspots, selectedHotspotId, handleHotspotPress] );

  const scrollToHotspotCard = useCallback( ( index: number ) => {
    // With nothing selected the carousel isn't mounted; it opens at the
    // selected index instead
    // scrollTo is a no-op, with no snap callback, when the carousel is
    // already at that index, so only expect a snap when it will move.
    // Otherwise the stale index would swallow a later swipe to it.
    if ( carouselRef.current && carouselRef.current.getCurrentIndex( ) !== index ) {
      programmaticScrollIndexRef.current = index;
      carouselRef.current.scrollTo( { index, animated: true } );
    }
  }, [] );

  // Tapping a hotspot marker slides the card carousel to that hotspot's pane.
  const handleHotspotMarkerPress = useCallback( ( hotspot: Hotspot, index: number ) => {
    if ( selectedHotspotId !== hotspot.id ) scrollToHotspotCard( index );
    handleHotspotPress( hotspot );
  }, [selectedHotspotId, scrollToHotspotCard, handleHotspotPress] );

  const lastDragEndRef = useRef( 0 );
  // Dropping a hotspot routes through where it was dropped. Its observations
  // stay where they are.
  const handleHotspotDragEnd = useCallback( (
    hotspot: Hotspot,
    index: number,
    { latitude, longitude }: LatLng,
  ) => {
    lastDragEndRef.current = Date.now( );
    const point = { latitude, longitude };
    if ( !isAtPoint( hotspot, point ) ) {
      moveHotspot( hotspot.id, point );
      if ( letterForHotspot( hotspot ) ) {
        // The new route is searched like any other change of stops
        setStops( prev => prev.map( s => ( s.fromHotspot && s.point && isAtPoint( hotspot, s.point )
          ? { ...s, point }
          : s ) ) );
        return;
      }
    } else if ( selectedHotspotId === hotspot.id ) {
      return;
    }
    scrollToHotspotCard( index );
    selectHotspot( { ...hotspot, centerLatitude: latitude, centerLongitude: longitude } );
  }, [moveHotspot, letterForHotspot, selectedHotspotId, scrollToHotspotCard, selectHotspot] );

  // Pressing the Explore tab again goes back to hotspot 1 and searches
  // the route again
  const handleTabPress = useCallback( () => {
    if ( !routeReady ) return;
    const firstHotspot = hotspots[firstHotspotIndex];
    if ( firstHotspot && selectedHotspotId !== firstHotspot.id ) {
      handleHotspotMarkerPress( firstHotspot, firstHotspotIndex );
    }
    refetch( { cancelRefetch: false } );
  }, [
    routeReady, hotspots, firstHotspotIndex, selectedHotspotId, handleHotspotMarkerPress, refetch,
  ] );
  useActiveTabPress( handleTabPress );

  // Card height is driven by the number of rows of text, so the hotspot
  // with the most rows is the tallest. Measuring that one (rather than the
  // visible one) keeps the bottom panel a fixed height as the user swipes.
  const tallestHotspot = useMemo( () => hotspots.reduce(
    ( tallest, hotspot ) => ( hotspotCardRows( hotspot ) > hotspotCardRows( tallest )
      ? hotspot
      : tallest ),
    hotspots[0],
  ), [hotspots] );

  // The card panel is shown only while a hotspot is selected
  const selectedHotspotIndex = hotspots.findIndex( h => h.id === selectedHotspotId );

  const handleObservationPress = useCallback( ( obs: HotspotObservation ) => {
    navigation.push( "ObsDetails", { uuid: obs.uuid } );
  }, [navigation] );

  // Opens the observations map in Explore with the current filters, zoomed
  // to the hotspot, and optionally narrowed to one species
  const openHotspotInExplore = useCallback( (
    hotspot: Hotspot,
    species?: HotspotSpecies,
  ) => {
    zustandStorage.setItem( "exploreObservationsLayout", "map" );
    // Otherwise the map restores the last viewport instead of the hotspot
    useStore.setState( state => ( {
      layout: { ...state.layout, lastExploreMapRegion: null },
    } ) );
    const taxon = species && {
      id: species.id,
      name: species.name,
      preferred_common_name: species.preferred_common_name,
    };
    // Explore V2 has no circle location, so use the circle's bounding box
    const { lat, lng, radiusKm } = hotspot.area;
    const dLat = radiusKm / 111.32;
    const dLng = dLat / Math.cos( ( lat * Math.PI ) / 180 );
    const subject = exploreV2State?.subject;
    // A species narrows a taxon subject; otherwise it's added as a taxon filter
    const replaceSubject = taxon && ( !subject || subject.type === "taxon" );
    const v2Filters = exploreV2State?.filters;
    navigation.navigate( "Explore", {
      ...( exploreV2State && {
        subject: replaceSubject
          ? { type: "taxon", taxon }
          : subject,
        sortBy: exploreV2State.sortBy,
        filters: taxon
          ? {
            ...v2Filters,
            taxonFilters: [
              ...( v2Filters?.taxonFilters || [] ).filter( f => f.exclude ),
              ...( replaceSubject
                ? []
                : [{ taxon, exclude: false }] ),
            ],
          }
          : v2Filters,
      } ),
      location: {
        placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
        bounds: {
          swlat: lat - dLat,
          swlng: lng - dLng,
          nelat: lat + dLat,
          nelng: lng + dLng,
        },
      },
      activeTab: OBSERVATIONS_TAB,
      // Explore opens on the view and sort last chosen from a hotspot link,
      // overriding activeTab and sortBy here, and keeps a layout and grid
      // overlays of its own, apart from the Explore tab's
      fromHotspot: true,
      ...( taxon && { taxon } ),
      lat: hotspot.area.lat,
      lng: hotspot.area.lng,
      // Rounded up (with a floor for single-point clusters) so the circle
      // still contains the cluster's farthest observation
      radius: Math.max( 0.1, Math.ceil( hotspot.area.radiusKm * 100 ) / 100 ),
      worldwide: false,
    } );
  }, [navigation, exploreV2State] );

  const handleSpeciesCountPress = useCallback(
    ( hotspot: Hotspot, species: HotspotSpecies ) => openHotspotInExplore( hotspot, species ),
    [openHotspotInExplore],
  );

  const handleSpeciesPress = useCallback( ( species: HotspotSpecies ) => {
    navigation.push( "TaxonDetails", { id: species.id } );
  }, [navigation] );

  const handleObservationCountPress = useCallback(
    ( hotspot: Hotspot ) => openHotspotInExplore( hotspot ),
    [openHotspotInExplore],
  );

  // What the cards call. They stay the same functions, so a card is drawn again
  // only when what it shows changes.
  const cardHandlers = {
    press: handleHotspotPress,
    addToRoute: handleAddHotspotToRoute,
    speciesPress: handleSpeciesPress,
    speciesCountPress: handleSpeciesCountPress,
    observationCountPress: handleObservationCountPress,
  };
  const cardHandlersRef = useRef( cardHandlers );
  useEffect( () => { cardHandlersRef.current = cardHandlers; } );
  const stableCardHandlers = useMemo( (): typeof cardHandlers => ( {
    press: hotspot => cardHandlersRef.current.press( hotspot ),
    addToRoute: hotspot => cardHandlersRef.current.addToRoute( hotspot ),
    speciesPress: species => cardHandlersRef.current.speciesPress( species ),
    speciesCountPress: ( hotspot, species ) => cardHandlersRef.current
      .speciesCountPress( hotspot, species ),
    observationCountPress: hotspot => cardHandlersRef.current.observationCountPress( hotspot ),
  } ), [] );

  // Hotspot stops are named by the letter of their pin on the map
  const stopLabel = useCallback( ( stop: Stop ) => {
    const letter = letterForStop( stop );
    return letter
      ? t( "Hotspot-letter", { letter } )
      : stop.text;
  }, [letterForStop, t] );

  const renderStopItem = useCallback( ( {
    item: stop, getIndex, drag, isActive,
  }: RenderItemParams<Stop> ) => {
    const index = getIndex() ?? 0;
    return (
      <ScaleDecorator>
        <View
          className={`flex-row items-center bg-white ${index < stops.length - 1
            ? "mb-2"
            : ""}`}
          // eslint-disable-next-line react-native/no-inline-styles
          style={{
            zIndex: stops.length - index,
            opacity: isActive
              ? 0.7
              : 1,
          }}
        >
          <TouchableOpacity
            onLongPress={drag}
            disabled={isActive}
            className="mr-2 p-1"
            accessibilityRole="button"
            accessibilityLabel={t( "Reorder-stop" )}
          >
            <INatIcon name="list" size={16} color={colors.darkGray} />
          </TouchableOpacity>
          <AddressInput
            placeholder={stopPlaceholder( index, stops.length, t )}
            value={stopLabel( stop )}
            onChangeText={text => handleStopTextChange( stop.id, text )}
            onSuggestionsChange={suggestions => handleStopSuggestionsChange( stop.id, suggestions )}
            confirmed={!!stop.point}
            dotColor={stopDotColor( index, stops.length )}
            nearbyLatLng={stops[index - 1]?.point ?? userLocation ?? undefined}
            onEmptyBlur={() => handleStopEmptyBlur( stop.id )}
            presetSuggestions={presetSuggestions}
            addressHistory={addressHistory}
          />
          {( stops.length > 2 || stop.text !== t( "Current-location" ) ) && (
            <TouchableOpacity
              onPress={() => handleRemoveStop( stop.id )}
              className="ml-2 p-1"
              accessibilityRole="button"
              accessibilityLabel={t( "Remove-stop" )}
            >
              <INatIcon name="close" size={16} color={colors.darkGray} />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={() => handleAddStopAfter( stop.id )}
            className="ml-2 p-1"
            accessibilityRole="button"
            accessibilityLabel={t( "Add-stop" )}
          >
            <INatIcon name="plus" size={16} color={colors.inatGreen} />
          </TouchableOpacity>
        </View>
      </ScaleDecorator>
    );
  }, [
    stops,
    stopLabel,
    userLocation,
    t,
    presetSuggestions,
    addressHistory,
    handleStopTextChange,
    handleStopSuggestionsChange,
    handleStopEmptyBlur,
    handleRemoveStop,
    handleAddStopAfter,
  ] );

  const handleOpenRouteInGoogleMaps = useCallback( () => {
    const routeStops = stops.filter( s => s.point );
    if ( routeStops.length < 2 ) return;
    // Searched stops go as their address so Google Maps shows the named place
    // rather than a dropped pin; hotspots and current location have no address
    // and keep their coordinates.
    const toParam = ( s: Stop ) => encodeURIComponent(
      s.text && !s.fromHotspot && s.text !== t( "Current-location" )
        ? s.text
        : `${s.point?.latitude},${s.point?.longitude}`,
    );
    // Omitting the origin makes Google Maps start from the device's live location
    const origin = routeStops[0].text === t( "Current-location" )
      ? ""
      : `&origin=${toParam( routeStops[0] )}`;
    const destination = toParam( routeStops[routeStops.length - 1] );
    // The separator is encoded too: iOS re-encodes a URL holding a bare "|",
    // which can garble the addresses' own encoding
    const waypoints = routeStops.slice( 1, -1 ).map( toParam ).join( "%7C" );
    const url = `https://www.google.com/maps/dir/?api=1${origin}&destination=${destination}`
      + `${waypoints
        ? `&waypoints=${waypoints}`
        : ""}&travelmode=driving`;
    Linking.openURL( url );
  }, [stops, t] );

  // Driving time of the route currently drawn: through the selected hotspot if
  // one is selected, otherwise the plain route. Parking time is excluded.
  const selectedDurationSec = selectedHotspotId
    ? hotspotRouteDurationSec
    : routeDurationSec;
  const totalDriveMinutes = selectedDurationSec === null
    ? null
    : Math.round( selectedDurationSec / 60 );

  // The search's detour is to where it found the hotspot, so a moved hotspot's
  // comes from the route through it, known only while it's selected
  const detourMinutesFor = ( hotspot: Hotspot ) => {
    if ( !movedHotspots[hotspot.id] ) return hotspot.detourMinutes;
    if (
      hotspot.id !== selectedHotspotId
      || hotspotRouteDurationSec === null
      || routeDurationSec === null
    ) return null;
    return Math.max( 0, Math.round( ( hotspotRouteDurationSec - routeDurationSec ) / 60 ) );
  };

  // Why there's less here than the settings ask for
  const noticeText = notice && {
    no_prediction: t( "No-prediction-for-these-filters" ),
    prediction_failed: t( "Species-could-not-be-predicted" ),
  }[notice];

  const collapseStops = useCallback( () => {
    Keyboard.dismiss();
    setActiveSuggestions( null );
    setStopsExpanded( false );
  }, [] );

  const firstStop = stops[0];
  const lastStop = stops[stops.length - 1];
  const totalDriveTime = !loading && totalDriveMinutes !== null && (
    <Body4 className="font-bold">
      {t( "Total-drive-time", {
        hours: Math.floor( totalDriveMinutes / 60 ),
        minutes: totalDriveMinutes % 60,
      } )}
    </Body4>
  );
  const googleMapsButton = (
    <INatIconButton
      className="w-8 h-8"
      icon="map"
      size={18}
      color={colors.darkGray}
      onPress={handleOpenRouteInGoogleMaps}
      disabled={confirmedStopPoints.length < 2}
      accessibilityLabel={t( "Open-route-in-Google-Maps" )}
      testID="WildlifeHotspotsScreen.openInGoogleMaps"
    />
  );

  const content = (
    <>
      {/* Stop inputs */}
      <View
        // Embedded under the Explore header, which already pads its bottom
        className="bg-white px-3 pb-2 border-b border-lightGray"
        style={styles.stopInputsContainer}
      >
        {stopsExpanded
          ? (
            <>
              <DraggableFlatList
                data={stops}
                keyExtractor={stop => stop.id}
                renderItem={renderStopItem}
                onDragEnd={handleReorderStops}
                scrollEnabled={false}
              />
              {/*
                Rendered in normal flow (not absolutely positioned) as a sibling of the
                draggable list so it can't be clipped by the list's ScrollView, hidden
                behind the map, or mispositioned by a stale measured offset.
              */}
              {activeSuggestions && (
                <View className="mt-1 bg-white border border-lightGray rounded-lg overflow-hidden">
                  {activeSuggestions.suggestions.map( result => (
                    <TouchableOpacity
                      accessibilityRole="button"
                      key={result.place_id}
                      className="px-3 py-2 border-b border-lightGray"
                      onPress={() => handleSelectStopSuggestion( activeSuggestions.stopId, result )}
                    >
                      <Body3 numberOfLines={2}>{result.display_name}</Body3>
                    </TouchableOpacity>
                  ) )}
                </View>
              )}
              <View className="flex-row items-center gap-2 mt-1 min-h-8">
                {totalDriveTime}
                {googleMapsButton}
                <INatIconButton
                  className="w-8 h-8 ml-auto"
                  icon="caret-up"
                  size={16}
                  color={colors.darkGray}
                  onPress={collapseStops}
                  accessibilityLabel={t( "Collapse-stops" )}
                />
              </View>
            </>
          )
          : (
            <>
              <View className="flex-row items-center">
                <TouchableOpacity
                  className="flex-1"
                  onPress={() => setStopsExpanded( true )}
                  accessibilityRole="button"
                  accessibilityLabel={t( "Edit-route-stops" )}
                  testID="WildlifeHotspotsScreen.stopsSummary"
                >
                  <Body3 numberOfLines={1}>
                    <Body3 style={{ color: stopDotColor( 0, stops.length ) }}>{"● "}</Body3>
                    {stopLabel( firstStop ) || stopPlaceholder( 0, stops.length, t )}
                    {"  →  "}
                    <Body3 style={{ color: stopDotColor( stops.length - 1, stops.length ) }}>
                      {"● "}
                    </Body3>
                    {stopLabel( lastStop ) || stopPlaceholder( stops.length - 1, stops.length, t )}
                    {stops.length > 2
                      && `  ·  ${t( "Route-stop-count", { count: stops.length } )}`}
                  </Body3>
                </TouchableOpacity>
                <INatIconButton
                  className="w-8 h-8"
                  icon="caret-down"
                  size={16}
                  color={colors.darkGray}
                  onPress={() => setStopsExpanded( true )}
                  accessibilityLabel={t( "Edit-route-stops" )}
                />
              </View>
              {totalDriveTime && (
                <View className="flex-row items-center gap-2 min-h-8">
                  {totalDriveTime}
                  {googleMapsButton}
                </View>
              )}
            </>
          )}
      </View>

      {/* Map */}
      <View className="flex-1">
        <Map
          ref={mapRef}
          initialRegion={initialRegion}
          onMapReady={() => setMapReady( true )}
          onViewportChange={handleViewportChange}
          showCurrentLocationButton
          showSwitchMapTypeButton
          showsUserLocation
          tileMapParams={heatmapParams}
          withObsTiles={isHeatmapShown}
          mapChildren={(
            <>
              {stops.map( ( stop, index ) => {
                const { point } = stop;
                if ( !point ) return null;
                // Hotspot stops are shown by their hotspot's own pin instead
                if ( stop.fromHotspot && hotspots.some( h => isAtPoint( h, point ) ) ) {
                  return null;
                }
                // Unless the current search didn't find that hotspot again
                const letter = letterForStop( stop );
                if ( letter ) {
                  return (
                    <Marker
                      key={stop.id}
                      coordinate={point}
                      anchor={{ x: 0.5, y: 0.5 }}
                      title={stopLabel( stop )}
                      draggable
                      onDragEnd={( { nativeEvent } ) => {
                        const { latitude, longitude } = nativeEvent.coordinate;
                        setStops( prev => prev.map( s => ( s.id === stop.id
                          ? { ...s, point: { latitude, longitude } }
                          : s ) ) );
                      }}
                      testID={`WildlifeHotspotsScreen.stopMarker.${stop.id}`}
                    >
                      <HotspotPin label={letter} />
                    </Marker>
                  );
                }
                return (
                  <Marker
                    key={stop.id}
                    coordinate={point}
                    pinColor={stopDotColor( index, stops.length )}
                    title={stop.text || `${t( "Stop-noun" )} ${index + 1}`}
                  />
                );
              } )}
              {routeCoords.length > 1 && (
                <Polyline
                  coordinates={routeCoords.map( toMapCoord )}
                  strokeColor={colors.blue}
                  strokeWidth={3}
                />
              )}
              {hotspotRouteCoords.length > 1 && (
                <Polyline
                  coordinates={hotspotRouteCoords.map( toMapCoord )}
                  strokeColor={colors.inatGreen}
                  strokeWidth={4}
                />
              )}
              {hotspots.map( ( hotspot, idx ) => (
                <Marker
                  key={hotspot.id}
                  coordinate={{
                    latitude: hotspot.centerLatitude,
                    longitude: hotspot.centerLongitude,
                  }}
                  anchor={{ x: 0.5, y: 0.5 }}
                  // Above the selected hotspot's observation dots, so its label stays visible
                  zIndex={selectedHotspotId === hotspot.id
                    ? 2
                    : 1}
                  onPress={() => {
                    if ( Date.now( ) - lastDragEndRef.current < TAP_AFTER_DRAG_MS ) return;
                    handleHotspotMarkerPress( hotspot, idx );
                  }}
                  // Touch and hold to pick it up
                  draggable
                  onDragEnd={( { nativeEvent } ) => handleHotspotDragEnd(
                    hotspot,
                    idx,
                    nativeEvent.coordinate,
                  )}
                  testID={`WildlifeHotspotsScreen.hotspotMarker.${hotspot.id}`}
                >
                  <HotspotPin
                    label={hotspotLabels[idx]}
                    selected={selectedHotspotId === hotspot.id}
                  />
                </Marker>
              ) )}
              {hotspots
                .find( h => h.id === selectedHotspotId )
                ?.observations.map( obs => (
                  <Marker
                    key={obs.uuid}
                    coordinate={{ latitude: obs.latitude, longitude: obs.longitude }}
                    anchor={{ x: 0.5, y: 0.5 }}
                    onPress={() => handleObservationPress( obs )}
                  >
                    <View className="w-2.5 h-2.5 rounded-full border border-white bg-inatGreen" />
                  </Marker>
                ) )}
            </>
          )}
        />

        {( loading || hotspotRouteLoading ) && (
          <View
            className={"absolute top-0 left-0 right-0 bottom-0 "
              + "items-center justify-center bg-white/60"}
          >
            <ActivityIndicator size={48} />
            <Body2 className="mt-3 text-darkGray">
              {loading
                ? t( "Searching-for-hotspots" )
                : t( "Loading-route" )}
            </Body2>
          </View>
        )}

        {noticeText && !loading && (
          <View
            className="absolute top-2 left-2 right-14 items-start"
            pointerEvents="none"
          >
            <View className="bg-white rounded-lg px-3 py-2">
              <Body4>{noticeText}</Body4>
            </View>
          </View>
        )}

        {/* After the loading overlay so settings can be changed mid-search; a
            change starts a new search that supersedes the running one. */}
        <INatIconButton
          className="absolute top-2 right-2 bg-white rounded-full w-10 h-10"
          icon="gear"
          size={20}
          color={colors.darkGray}
          onPress={() => setShowSettingsSheet( true )}
          accessibilityLabel={t( "Change-hotspot-settings" )}
          testID="WildlifeHotspotsScreen.settings"
        />
      </View>

      {/* Hidden copy of the tallest hotspot card, used only to measure the
          height the section below should hold for every card in the set. */}
      {tallestHotspot && (
        <View
          style={[styles.hiddenHotspotMeasure, { width: windowWidth }]}
          pointerEvents="none"
          aria-hidden
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          onLayout={( { nativeEvent } ) => {
            // Not reset per result set: onLayout only fires when the size
            // changes, so a reset would leave the fallback height in place.
            setHotspotCardHeight(
              Math.ceil( nativeEvent.layout.height ) + HOTSPOT_CARD_HEIGHT_BUFFER,
            );
          }}
        >
          <HotspotListItem
            hotspot={tallestHotspot}
            detourMinutes={tallestHotspot.detourMinutes}
            label="1"
            selected={false}
            onPress={() => null}
            onAddToRoute={() => null}
          />
        </View>
      )}

      {/* Hotspot cards, swiped horizontally to change the selected hotspot */}
      {( selectedHotspotIndex !== -1 || error ) && (
        <View
          className="bg-lightGray border-t border-lightGray"
          // Add the bottom safe-area inset so the card's action buttons clear
          // the home indicator. When a bottom tab bar is present it already
          // covers that area, so the inset is zero.
          style={{
            height: ( hotspotCardHeight ?? FALLBACK_HOTSPOT_CARD_HEIGHT ) + bottomInset,
            paddingBottom: bottomInset,
          }}
        >
          {error
            ? (
              <View className="p-4 items-center">
                <Body2 className="text-darkGray text-center">{error}</Body2>
              </View>
            )
            : (
              <Carousel
                ref={carouselRef}
                key={`WildlifeHotspotsCarousel-${windowWidth}-${hotspots.length}`}
                testID="WildlifeHotspotsScreen.carousel"
                data={hotspots}
                width={windowWidth}
                defaultIndex={selectedHotspotIndex}
                loop={false}
                onSnapToItem={handleHotspotSwipe}
                renderItem={( { item: hotspot, index } ) => (
                  <View className="flex-1">
                    <HotspotListItem
                      hotspot={hotspot}
                      detourMinutes={detourMinutesFor( hotspot )}
                      label={hotspotLabels[index]}
                      selected={selectedHotspotId === hotspot.id}
                      onPress={stableCardHandlers.press}
                      onAddToRoute={letterForHotspot( hotspot )
                        ? undefined
                        : stableCardHandlers.addToRoute}
                      onSpeciesPress={stableCardHandlers.speciesPress}
                      onSpeciesCountPress={stableCardHandlers.speciesCountPress}
                      onObservationCountPress={stableCardHandlers.observationCountPress}
                    />
                  </View>
                )}
              />
            )}
        </View>
      )}
    </>
  );

  const settingsSheet = showSettingsSheet && (
    <HotspotSettingsSheet onPressClose={() => setShowSettingsSheet( false )} />
  );

  return (
    <View className="flex-1" testID="WildlifeHotspotsScreen">
      {content}
      {settingsSheet}
    </View>
  );
};

export default WildlifeHotspotsScreen;
