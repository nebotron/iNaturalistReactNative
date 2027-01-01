import { useNetInfo } from "@react-native-community/netinfo";
import classnames from "classnames";
import {
  Body2,
  Button,
  DetailsMap,
  Heading2,
  Heading4,
  Map,
  Modal,
} from "components/SharedComponents";
import {
  getMapRegion,
  getObservationCoordinates,
  TILE_URL,
} from "components/SharedComponents/Map/helpers/mapHelpers";
import type { MapObservation } from "components/SharedComponents/Map/Map";
import { View } from "components/styledComponents";
import React, { useEffect, useState } from "react";
import { UrlTile } from "react-native-maps";
import {
  OBSERVATION_TILE_CACHE_PATH,
  OBSERVATION_TILE_MAX_AGE_S,
  pruneObservationTileCache,
} from "sharedHelpers/observationTileCache";
import { useAuthenticatedQuery, useTranslation } from "sharedHooks";

import type { RangeTaxon } from "./fetchComparedRanges";
import fetchComparedRanges from "./fetchComparedRanges";
import RangeLegend from "./RangeLegend";

const MAP_HEIGHT = 300;
const MAP_SPACE_STYLE = { height: MAP_HEIGHT };
// The busiest squares are solid, and would hide the other taxa there
const TILE_OPACITY = 0.7;
const MODAL_STYLE = { margin: 0 };

const observationTiles = ( taxonId: number, color: number[] ) => {
  const hex = color.map( value => value.toString( 16 ).padStart( 2, "0" ) ).join( "" );
  return `${TILE_URL}/grid/{z}/{x}/{y}.png?taxon_id=${taxonId}&verifiable=true&color=%23${hex}`;
};

interface Props {
  // Marked on the map, which opens around it
  observation?: MapObservation | null;
  taxa: RangeTaxon[];
}

// Where the compared taxa have been observed, all on one map
const RangeComparison = ( { observation, taxa }: Props ) => {
  const { t } = useTranslation( );
  const { isConnected } = useNetInfo( );
  const [hiddenIds, setHiddenIds] = useState<number[]>( [] );
  const [showMapModal, setShowMapModal] = useState( false );
  const { data, isError } = useAuthenticatedQuery(
    ["fetchComparedRanges", taxa],
    optsWithAuth => fetchComparedRanges( taxa, optsWithAuth ),
  );
  const coordinates = getObservationCoordinates( observation );
  const region = data && { ...getMapRegion( data.bounds ), ...coordinates };
  const mappedObservation = coordinates && observation
    ? observation
    : undefined;

  useEffect( ( ) => {
    pruneObservationTileCache( );
  }, [] );

  if ( isError ) return null;

  const toggle = ( taxonId: number ) => setHiddenIds( ids => ( ids.includes( taxonId )
    ? ids.filter( id => id !== taxonId )
    : [...ids, taxonId] ) );

  const closeMap = ( ) => setShowMapModal( false );

  const tiles = data?.ranges
    .filter( ( { taxon } ) => !hiddenIds.includes( taxon.id ) )
    .map( ( { taxon, color } ) => (
      <UrlTile
        key={taxon.id}
        offlineMode={isConnected === false}
        opacity={TILE_OPACITY}
        testID={`RangeComparison.observations.${taxon.id}`}
        tileCacheMaxAge={OBSERVATION_TILE_MAX_AGE_S}
        tileCachePath={OBSERVATION_TILE_CACHE_PATH}
        tileSize={512}
        urlTemplate={observationTiles( taxon.id, color )}
        zIndex={1}
      />
    ) );

  return (
    <View className="mt-8" testID="RangeComparison">
      <Heading4 className="mb-3">{t( "RANGES" )}</Heading4>
      {data && region
        ? (
          <>
            <View className="-mx-4" style={MAP_SPACE_STYLE}>
              <Map
                initialRegion={region}
                mapChildren={tiles}
                mapHeight={MAP_HEIGHT}
                observation={mappedObservation}
                openMapScreen={( ) => setShowMapModal( true )}
                scrollEnabled={false}
                zoomEnabled={false}
                zoomTapEnabled={false}
              />
            </View>
            <RangeLegend
              className="mt-4"
              hiddenIds={hiddenIds}
              onToggle={toggle}
              ranges={data.ranges}
            />
            <Body2 className="mt-4">{t( "Squares-show-where-taxa-were-observed" )}</Body2>
            <Button
              className="mt-4"
              onPress={( ) => setShowMapModal( true )}
              text={t( "EXPAND-MAP" )}
            />
            <Modal
              animationIn="fadeIn"
              animationOut="fadeOut"
              closeModal={closeMap}
              disableSwipeDirection
              modal={(
                <DetailsMap
                  closeModal={closeMap}
                  coordinateString={coordinates
                    ? t( "Lat-Lon", coordinates )
                    : undefined}
                  headerTitle={<Heading2 className="m-0">{t( "Ranges" )}</Heading2>}
                  initialRegion={region}
                  mapChildren={tiles}
                  observation={mappedObservation}
                  tileMapParams={null}
                >
                  <RangeLegend
                    // Below the buttons an observation's map has in its top corners
                    className={classnames(
                      "absolute left-3 right-3",
                      mappedObservation
                        ? "top-20"
                        : "top-3",
                    )}
                    hiddenIds={hiddenIds}
                    onToggle={toggle}
                    ranges={data.ranges}
                  />
                </DetailsMap>
              )}
              showModal={showMapModal}
              style={MODAL_STYLE}
            />
          </>
        )
        : (
          // As tall as the map, so little moves when that takes its place
          <View className="-mx-4 bg-lightGray" style={MAP_SPACE_STYLE} />
        )}
    </View>
  );
};

export default RangeComparison;
