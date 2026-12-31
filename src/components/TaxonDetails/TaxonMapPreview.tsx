import { searchObservations } from "api/observations";
import type { ApiTaxon } from "api/types";
import {
  Button,
  DetailsMap,
  Heading4,
  Map,
  Modal,
} from "components/SharedComponents";
import { getMapRegion } from "components/SharedComponents/Map/helpers/mapHelpers";
import {
  View,
} from "components/styledComponents";
import type { ComponentRef, Ref } from "react";
import React, { useState } from "react";
import type { Region } from "react-native-maps";
import type { RealmTaxon } from "realmModels/types";
import fetchSpeciesRange from "sharedHelpers/speciesRanges";
import { useQuery, useTranslation } from "sharedHooks";
import useAuthenticatedQuery from "sharedHooks/useAuthenticatedQuery";
import useStore from "stores/useStore";

import PredictedRangeOverlay from "./PredictedRangeOverlay";
import PredictedRangeToggle from "./PredictedRangeToggle";
import TaxonDetailsTitle from "./TaxonDetailsTitle";

const ONE_HOUR_MS = 3600000;
const SPECIES_RANK_LEVEL = 10;
const MAP_HEIGHT = 230;
const MAP_SPACE_STYLE = { height: MAP_HEIGHT };

interface Props {
  containerRef?: Ref<ComponentRef<typeof View>>;
  // The map is left out until then: making one takes hundreds of MB of memory
  isNearScreen: boolean;
  onLayout?: ( ) => void;
  observation: object;
  showSpeciesSeenCheckmark: boolean;
  taxon: ApiTaxon | RealmTaxon;
}

const TaxonMapPreview = ( {
  containerRef,
  isNearScreen,
  observation,
  onLayout,
  showSpeciesSeenCheckmark,
  taxon,
}: Props ) => {
  const { t } = useTranslation( );
  const [showMapModal, setShowMapModal] = useState( false );
  // Where the expanded map has been moved to
  const [movedRegion, setMovedRegion] = useState<Region | null>( null );
  const obsParams = {
    taxon_id: taxon.id,
    verifiable: true,
  };

  // TODO: add a loading indicator for map preview
  // TODO: enable fields if it makes sense
  // https://linear.app/inaturalist/issue/MOB-1360/enable-fields-for-searchobservations-in-taxonmappreview
  const {
    data: obsSearchResponse,
  } = useAuthenticatedQuery(
    ["fetchTaxonBoundingBox", taxon.id],
    optsWithAuth => searchObservations( {
      ...obsParams,
      return_bounds: true,
      per_page: 0,
      ttl: -1,
    }, optsWithAuth ),
    // The bounding box of a taxon's observations changes very slowly, so
    // avoid refetching on every mount.
    {
      enabled: !!taxon.id,
      gcTime: ONE_HOUR_MS,
      staleTime: ONE_HOUR_MS,
    },
  );

  const isPredictedRangeShown = useStore( state => state.layout.isPredictedRangeShown );
  const { data: range } = useQuery(
    ["fetchSpeciesRange", taxon.id],
    async ( ) => ( taxon.id
      ? fetchSpeciesRange( taxon.id )
      : null ),
    {
      enabled: taxon.rank_level === SPECIES_RANK_LEVEL,
      // Read from the app itself, so it works offline and never changes
      networkMode: "always",
      retry: false,
      staleTime: Infinity,
    },
  );
  const renderRange = ( region: Region ) => !!range && isPredictedRangeShown && (
    <PredictedRangeOverlay range={range} region={region} taxonId={taxon.id} />
  );
  const rangeToggle = !!range && <PredictedRangeToggle />;

  const closeMap = ( ) => {
    setShowMapModal( false );
    // It opens where it first did
    setMovedRegion( null );
  };

  const hasObservationResults = obsSearchResponse?.total_results > 0;
  const hasBounds = obsSearchResponse?.total_bounds;

  if ( hasBounds && hasObservationResults ) {
    const region = getMapRegion( obsSearchResponse?.total_bounds );
    if ( observation ) {
      const lat = observation.privateLatitude || observation.latitude;
      const lng = observation.privateLongitude || observation.longitude;
      if ( typeof ( lat ) === "number" && typeof ( lng ) === "number" ) {
        region.latitude = lat;
        region.longitude = lng;
      }
    }

    return (
      <View
        ref={containerRef}
        className="relative h-[390px]"
        onLayout={onLayout}
        testID="TaxonMapPreview"
      >
        <Heading4 className="mb-3">{t( "MAP" )}</Heading4>
        {isNearScreen
          ? (
            <Map
              mapHeight={MAP_HEIGHT}
              mapViewClassName="-mx-3"
              observation={observation}
              openMapScreen={() => setShowMapModal( true )}
              initialRegion={region}
              mapChildren={renderRange( region )}
              scrollEnabled={false}
              tileMapParams={obsParams}
              withObsTiles
              zoomEnabled={false}
              zoomTapEnabled={false}
            >
              {rangeToggle}
            </Map>
          )
          : (
            // Laid out as the map is, so nothing moves when that takes its place
            <View
              className="flex-1 h-full -mx-3 bg-lightGray"
              style={MAP_SPACE_STYLE}
              testID="TaxonMapPreview.space"
            />
          )}
        <Button
          text={t( "EXPAND-MAP" )}
          className="mt-4"
          onPress={() => {
            setShowMapModal( true );
          }}
        />
        <Modal
          animationIn="fadeIn"
          animationOut="fadeOut"
          showModal={showMapModal}
          closeModal={closeMap}
          disableSwipeDirection
          // eslint-disable-next-line react-native/no-inline-styles
          style={{ margin: 0 }}
          modal={(
            <DetailsMap
              initialRegion={region}
              observation={observation}
              closeModal={closeMap}
              mapChildren={renderRange( movedRegion ?? region )}
              onViewportChange={setMovedRegion}
              tileMapParams={obsParams}
              headerTitle={(
                <TaxonDetailsTitle
                  taxon={taxon}
                  showSpeciesSeenCheckmark={showSpeciesSeenCheckmark}
                />
              )}
            >
              {rangeToggle}
            </DetailsMap>
          )}
        />
      </View>
    );
  }

  return null;
};

export default TaxonMapPreview;
