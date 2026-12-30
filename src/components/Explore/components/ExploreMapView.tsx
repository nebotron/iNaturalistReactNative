import { useQuery } from "@tanstack/react-query";
import fetchPlace from "api/places";
import type { ApiTotalBounds } from "api/types";
import type {
  ExploreQueryParams,
  NearbyCoords,
} from "components/Explore/helpers/buildQueryParams";
import mapTargetKey from "components/Explore/helpers/mapTargetKey";
import Button from "components/SharedComponents/Buttons/Button";
import {
  boundingBoxGeojsonToBounds,
  getMapRegion,
  longitudeSpan,
  metersToLatitudeDelta,
  regionForViewportWidth,
  regionFromBounds,
} from "components/SharedComponents/Map/helpers/mapHelpers";
import Map from "components/SharedComponents/Map/Map";
import MapLoadingIndicator from "components/SharedComponents/Map/MapLoadingIndicator";
import { View } from "components/styledComponents";
import { EXPLORE_PLACE_MODE } from "providers/ExploreContext";
import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from "react";
import type MapView from "react-native-maps";
import type { Region } from "react-native-maps";
import { log } from "sharedHelpers/logger";
import { DEFAULT_EXPLORE_V2_NEARBY_RADIUS_KM } from "sharedHelpers/nearbyRadius";
import { useTranslation } from "sharedHooks";
import useStore from "stores/useStore";
import { getShadow } from "styles/global";

const WORLDWIDE_REGION: Region = {
  latitude: 0,
  longitude: 0,
  latitudeDelta: 180,
  longitudeDelta: 180,
};

// A worldwide search frames the map on the results so a regional taxon isn't off screen,
// but for a global result set the API's total_bounds cover the globe and are not something
// to frame on.
const isGlobalBounds = ( {
  swlat, swlng, nelat, nelng,
}: ApiTotalBounds ) => (
  Math.abs( nelat - swlat ) >= 120 || longitudeSpan( swlng, nelng ) >= 300
);

const regionForResults = ( bounds: ApiTotalBounds, placeMode: EXPLORE_PLACE_MODE ) => (
  placeMode === EXPLORE_PLACE_MODE.WORLDWIDE && isGlobalBounds( bounds )
    ? WORLDWIDE_REGION
    : getMapRegion( bounds )
);

// The smallest region holding the whole nearby search circle
const regionForNearby = ( lat: number, lng: number, radiusKm: number ): Region => {
  const diameterMeters = radiusKm * 2000;
  const { longitudeDelta } = regionForViewportWidth( lat, diameterMeters, 1, 1 );
  return {
    latitude: lat,
    longitude: lng,
    latitudeDelta: Math.min( metersToLatitudeDelta( diameterMeters, lat ), 180 ),
    longitudeDelta,
  };
};

const logger = log.extend( "ExploreMapView" );

const fetchPlaceBounds = async ( placeId: number ) => {
  const place = await fetchPlace( placeId, { fields: { bounding_box_geojson: true } } );
  return boundingBoxGeojsonToBounds( place?.bounding_box_geojson );
};

const DROP_SHADOW = getShadow( {
  offsetHeight: 4,
  elevation: 6,
} );

interface Props {
  appliedSearchCount: number;
  isLoading: boolean;
  mapAreaBounds?: ApiTotalBounds;
  nearbyCoords?: NearbyCoords;
  onRedoSearchPress?: ( _bounds: ApiTotalBounds ) => void;
  placeMode: EXPLORE_PLACE_MODE;
  // The place a PLACE search is filtered to; the map frames its bounding box
  placeId?: number;
  queryParams: ExploreQueryParams;
  // Put the map back where the user left it when it mounts again, e.g. on
  // returning to the Explore tab
  restoreView?: boolean;
  totalBounds?: ApiTotalBounds;
}

const ExploreMapView = ( {
  appliedSearchCount,
  isLoading,
  mapAreaBounds,
  nearbyCoords,
  onRedoSearchPress,
  placeMode,
  placeId,
  queryParams,
  restoreView = false,
  totalBounds,
}: Props ) => {
  const { t } = useTranslation( );
  const mapRef = useRef<MapView | null>( null );
  // The search the user panned away from. The "Redo search in this area"
  // button shows only while that is still the current search, so a new search
  // moving the map out from under the user hides it without a reset.
  const [pannedFrom, setPannedFrom] = useState<{
    placeMode: EXPLORE_PLACE_MODE;
    targetRegion?: Region;
  } | null>( null );
  const {
    swlat, swlng, nelat, nelng,
  } = totalBounds || {};

  const nearbyRadiusKm = queryParams.radius ?? DEFAULT_EXPLORE_V2_NEARBY_RADIUS_KM;
  const nearbyRegion = useMemo( ( ): Region | undefined => (
    nearbyCoords
      ? regionForNearby( nearbyCoords.lat, nearbyCoords.lng, nearbyRadiusKm )
      : undefined
  ), [nearbyCoords, nearbyRadiusKm] );

  // the corners being undefined here represents a loading state
  const boundsRegion = useMemo( ( ): Region | undefined => {
    const hasBounds = swlat !== undefined
      && swlng !== undefined
      && nelat !== undefined
      && nelng !== undefined;
    return hasBounds
      ? regionForResults( {
        swlat, swlng, nelat, nelng,
      }, placeMode )
      : undefined;
  }, [swlat, swlng, nelat, nelng, placeMode] );

  const isPlaceSearch = placeMode === EXPLORE_PLACE_MODE.PLACE && !!placeId;
  const {
    data: placeBounds,
    error: placeBoundsError,
    isFetched: placeBoundsFetched,
  } = useQuery( {
    queryKey: ["exploreV2PlaceBounds", placeId],
    queryFn: ( ) => fetchPlaceBounds( placeId as number ),
    enabled: isPlaceSearch,
    staleTime: Infinity,
  } );
  const placeBoundsMissing = isPlaceSearch && placeBoundsFetched && !placeBounds;

  // Every place should have a bounding box, so not getting one is a bug or a failed request
  useEffect( ( ) => {
    if ( !placeBoundsMissing ) return;
    const reason = placeBoundsError?.message || "none in response";
    logger.error( `No bounding box for Explore place ${placeId}: ${reason}` );
  }, [placeBoundsMissing, placeId, placeBoundsError] );

  // A place search frames the place itself, as tightly as it fits. Without its
  // bounding box there's nothing to frame, so show the whole world.
  const placeRegion = useMemo( ( ): Region | undefined => {
    if ( placeBounds ) return regionFromBounds( placeBounds );
    return placeBoundsMissing
      ? WORLDWIDE_REGION
      : undefined;
  }, [placeBounds, placeBoundsMissing] );

  // in explore, we unmount the map when switching between views
  // where ExploreV1 moves it off the screen, still mounted
  // mapAreaRegion specifies the initial map area for the remount after switching views
  const mapAreaRegion = useMemo( ( ): Region | undefined => (
    placeMode === EXPLORE_PLACE_MODE.MAP_AREA && mapAreaBounds
      ? regionFromBounds( mapAreaBounds )
      : undefined
  ), [placeMode, mapAreaBounds] );

  // Map area bounds come from two places: this map reporting where the user panned
  // (the map is already there, so the camera must not chase them), and a saved search
  // handing us an area chosen somewhere else (the camera has to move). The search's
  // appliedSearchCount tells them apart: remember which applied search our last redo
  // belonged to, and any map area arriving under a newer count came from outside.
  const [redoAppliedSearchCount, setRedoAppliedSearchCount] = useState( appliedSearchCount );

  // The region the camera should be showing for the current context
  const cameraRegion = useMemo( ( ): Region | undefined => {
    if ( placeMode === EXPLORE_PLACE_MODE.NEARBY ) return nearbyRegion;
    if ( isPlaceSearch ) return placeRegion;
    if ( placeMode === EXPLORE_PLACE_MODE.MAP_AREA ) {
      return appliedSearchCount === redoAppliedSearchCount
        ? undefined
        : mapAreaRegion;
    }
    return boundsRegion;
  }, [
    placeMode,
    nearbyRegion,
    isPlaceSearch,
    placeRegion,
    boundsRegion,
    mapAreaRegion,
    appliedSearchCount,
    redoAppliedSearchCount,
  ] );

  // cameraRegion is what we show based on a search, but the user can have panned away so we can't
  // count on it being the currently shown area
  //
  // when applying a search with the same cameraRegion, fold in appliedSearchCount so it resolves as
  // a new object and the map will animate to it, handling a case where the user is panned away
  const targetRegion = useMemo(
    ( ) => cameraRegion && { ...cameraRegion, appliedSearchCount },
    [cameraRegion, appliedSearchCount],
  );

  // The search being shown. Unlike the region it frames, this doesn't change when
  // the results are refetched.
  const targetKey = useMemo(
    ( ) => mapTargetKey( queryParams, appliedSearchCount ),
    [queryParams, appliedSearchCount],
  );
  // Where the Hotspots view's map was, if the user came from there with this search
  const [hotspotsView] = useState( ( ) => {
    const { hotspotsMapView } = useStore.getState( );
    return hotspotsMapView?.targetKey === targetKey
      ? hotspotsMapView
      : null;
  } );
  // Otherwise where this map was left the last time it was on screen
  const [savedView] = useState( ( ) => hotspotsView || (
    restoreView
      ? useStore.getState( ).exploreMapView
      : null
  ) );
  const setExploreMapView = useStore( s => s.setExploreMapView );
  const setHotspotsMapView = useStore( s => s.setHotspotsMapView );
  useEffect( ( ) => {
    if ( !hotspotsView ) return;
    setHotspotsMapView( null );
    // The map doesn't report the region it opens on
    if ( restoreView ) setExploreMapView( hotspotsView );
  }, [hotspotsView, restoreView, setExploreMapView, setHotspotsMapView] );
  // The search the saved view belongs to. While the map is still showing that
  // search it stays where the user left it, rather than moving to frame it again.
  const [restoredTargetKey, setRestoredTargetKey] = useState( savedView?.targetKey );
  const isRestoredTarget = restoredTargetKey !== undefined && targetKey === restoredTargetKey;
  // Once the search moves on, the saved view no longer applies, even if the search
  // comes back to it
  if ( restoredTargetKey !== undefined && targetKey !== restoredTargetKey ) {
    setRestoredTargetKey( undefined );
  }
  const regionToAnimate = isRestoredTarget
    ? undefined
    : targetRegion;

  const initialRegion = savedView?.region || mapAreaRegion || cameraRegion || WORLDWIDE_REGION;

  const showRedoSearch = ( pannedFrom !== null
    && pannedFrom.placeMode === placeMode
    && pannedFrom.targetRegion === targetRegion )
    || ( isRestoredTarget && !!savedView?.panned );

  // The map moves to each new search on its own, and Android doesn't report
  // where it ends up, so remember the search's region as where the map is
  useEffect( ( ) => {
    if ( !restoreView || !regionToAnimate || !cameraRegion ) return;
    setExploreMapView( { region: cameraRegion, targetKey, panned: false } );
  }, [restoreView, regionToAnimate, cameraRegion, targetKey, setExploreMapView] );

  // Fires after the user moves the map, which shows the redo button by then
  const handleRegionChangeComplete = useCallback( ( region: Region ) => {
    if ( !restoreView ) return;
    setExploreMapView( { region, targetKey, panned: showRedoSearch } );
  }, [restoreView, targetKey, showRedoSearch, setExploreMapView] );

  const handlePanDrag = useCallback( ( ) => {
    setPannedFrom( previous => (
      previous?.placeMode === placeMode && previous?.targetRegion === targetRegion
        ? previous
        : { placeMode, targetRegion }
    ) );
  }, [placeMode, targetRegion] );

  const handleRedoSearchPress = useCallback( async ( ) => {
    const bounds = await mapRef.current?.getMapBoundaries( );
    if ( !bounds ) return;
    // Everything below has to land in the same render as the new search. Letting go of
    // the restored view any sooner moves the map back to frame the old one.
    setPannedFrom( null );
    setRestoredTargetKey( undefined );
    setRedoAppliedSearchCount( appliedSearchCount );
    onRedoSearchPress?.( {
      swlat: bounds.southWest.latitude,
      swlng: bounds.southWest.longitude,
      nelat: bounds.northEast.latitude,
      nelng: bounds.northEast.longitude,
    } );
  }, [appliedSearchCount, onRedoSearchPress] );

  return (
    <View className="flex-1 overflow-hidden h-full">
      <Map
        ref={mapRef}
        initialRegion={initialRegion}
        isLoading={isLoading}
        onPanDrag={handlePanDrag}
        onRegionChangeComplete={handleRegionChangeComplete}
        regionToAnimate={regionToAnimate}
        showCurrentLocationButton
        showsCompass={false}
        showSwitchMapTypeButton
        showsUserLocation
        switchMapTypeButtonClassName="right-5 bottom-20"
        tileMapParams={queryParams}
        withPressableObsTiles
      />
      {showRedoSearch && (
        <View
          className="absolute top-5 left-0 right-0 items-center z-10"
          style={DROP_SHADOW}
          testID="ExploreMapView.redoSearch"
        >
          <Button
            text={t( "REDO-SEARCH-IN-MAP-AREA" )}
            level="focus"
            onPress={handleRedoSearchPress}
          />
        </View>
      )}
      {isLoading && <MapLoadingIndicator testID="ExploreMapView.loading" />}
    </View>
  );
};

export default ExploreMapView;
