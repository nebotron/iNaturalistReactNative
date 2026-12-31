import { useNetInfo } from "@react-native-community/netinfo";
import {
  Body2,
  Button,
  DetailsMap,
  Heading2,
  Heading4,
  Map,
  Modal,
} from "components/SharedComponents";
import { getMapRegion, TILE_URL } from "components/SharedComponents/Map/helpers/mapHelpers";
import { View } from "components/styledComponents";
import PredictedRangeOverlay from "components/TaxonDetails/PredictedRangeOverlay";
import React, { useEffect, useMemo, useState } from "react";
import type { Region } from "react-native-maps";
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
const MODAL_STYLE = { margin: 0 };

const observationTiles = ( taxonId: number, color: number[] ) => {
  const hex = color.map( value => value.toString( 16 ).padStart( 2, "0" ) ).join( "" );
  return `${TILE_URL}/grid/{z}/{x}/{y}.png?taxon_id=${taxonId}&verifiable=true&color=%23${hex}`;
};

interface Props {
  taxa: RangeTaxon[];
}

// Where the compared taxa occur, all on one map
const RangeComparison = ( { taxa }: Props ) => {
  const { t } = useTranslation( );
  const { isConnected } = useNetInfo( );
  const [hiddenIds, setHiddenIds] = useState<number[]>( [] );
  const [showMapModal, setShowMapModal] = useState( false );
  // Where the expanded map has been moved to
  const [movedRegion, setMovedRegion] = useState<Region | null>( null );
  const { data, isError } = useAuthenticatedQuery(
    ["fetchComparedRanges", taxa],
    optsWithAuth => fetchComparedRanges( taxa, optsWithAuth ),
  );
  const region = useMemo( ( ) => data && getMapRegion( data.bounds ), [data] );
  const hasObservations = !!data?.ranges.some( ( { range } ) => !range );
  const hasPredictions = !!data?.ranges.some( ( { range } ) => range );

  useEffect( ( ) => {
    if ( hasObservations ) pruneObservationTileCache( );
  }, [hasObservations] );

  if ( isError ) return null;

  const toggle = ( taxonId: number ) => setHiddenIds( ids => ( ids.includes( taxonId )
    ? ids.filter( id => id !== taxonId )
    : [...ids, taxonId] ) );

  const closeMap = ( ) => {
    setShowMapModal( false );
    // It opens where it first did
    setMovedRegion( null );
  };

  const renderRanges = ( shownRegion: Region ) => data?.ranges
    .filter( ( { taxon } ) => !hiddenIds.includes( taxon.id ) )
    .map( ( { taxon, color, range } ) => ( range
      ? (
        <PredictedRangeOverlay
          key={taxon.id}
          range={range}
          region={shownRegion}
          taxonId={taxon.id}
        />
      )
      : (
        <UrlTile
          key={taxon.id}
          offlineMode={isConnected === false}
          testID={`RangeComparison.observations.${taxon.id}`}
          tileCacheMaxAge={OBSERVATION_TILE_MAX_AGE_S}
          tileCachePath={OBSERVATION_TILE_CACHE_PATH}
          tileSize={512}
          urlTemplate={observationTiles( taxon.id, color )}
          zIndex={1}
        />
      ) ) );

  return (
    <View className="mt-8" testID="RangeComparison">
      <Heading4 className="mb-3">{t( "RANGES" )}</Heading4>
      {data && region
        ? (
          <>
            <View className="-mx-4" style={MAP_SPACE_STYLE}>
              <Map
                initialRegion={region}
                mapChildren={renderRanges( region )}
                mapHeight={MAP_HEIGHT}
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
            {hasPredictions && (
              <Body2 className="mt-4">{t( "Shading-shows-predicted-ranges" )}</Body2>
            )}
            {hasObservations && (
              <Body2 className="mt-4">{t( "Squares-show-observations-of-taxa" )}</Body2>
            )}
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
                  headerTitle={<Heading2 className="m-0">{t( "Ranges" )}</Heading2>}
                  initialRegion={region}
                  mapChildren={renderRanges( movedRegion ?? region )}
                  onViewportChange={setMovedRegion}
                  tileMapParams={null}
                >
                  <RangeLegend
                    className="absolute top-3 left-3 right-3"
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
