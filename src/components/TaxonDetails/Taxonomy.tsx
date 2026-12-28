import { useNavigation } from "@react-navigation/native";
import type { TaxonChild } from "api/taxa";
import classnames from "classnames";
import {
  ActivityIndicator,
  Body3,
  Button,
  Heading4,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import type {
  NearbyLocation,
  NoBottomTabStackScreenProps,
  TabStackScreenProps,
  TaxonTreeFilter,
  TaxonTreeParams,
  TaxonTreeStep,
} from "navigation/types";
import React, { useState } from "react";
import type { View as RNView } from "react-native";
import fetchCoarseUserLocation from "sharedHelpers/fetchCoarseUserLocation";
import { isMinorRank } from "sharedHelpers/taxonTree";
import { useCurrentUser, useTranslation } from "sharedHooks";

import TaxonChildren from "./TaxonChildren";
import type { TreeTaxon } from "./TaxonTreeRow";
import TaxonTreeRow from "./TaxonTreeRow";

type LineageTaxon = TreeTaxon & {
  // What a live Realm taxon calls it
  defaultPhoto?: { url?: string | null } | null;
};

interface Props {
  // Its children are missing until they load, and for good if it has none
  taxon: LineageTaxon & {
    ancestors?: LineageTaxon[];
    children?: TaxonChild[];
  };
  hideNavButtons?: boolean;
  selectableForExplore?: boolean;
  // The tree this one carries on from
  tree?: TaxonTreeParams;
  getRowPositions?: ( ) => Record<number, number>;
  isLoading?: boolean;
  // Something above the rows changed size
  onLayout?: ( ) => void;
  // Given when loading the taxon failed
  onRetry?: ( ) => void;
  setRowRef?: ( taxonId: number, row: RNView | null ) => void;
}

// About 10 km, plenty for a search this wide, and it lets results be reused as the phone moves
const roundCoordinate = ( value: number ) => Math.round( value * 10 ) / 10;

// Only what a row shows, as plain data that can go in route params
const toTreeStep = ( taxon: LineageTaxon ): TaxonTreeStep => ( {
  id: taxon.id,
  name: taxon.name,
  preferred_common_name: taxon.preferred_common_name,
  rank: taxon.rank,
  rank_level: taxon.rank_level,
  default_photo: { url: taxon.default_photo?.url || taxon.defaultPhoto?.url },
} );

// Everything a taxon is in, the taxon, and everything directly in it. Tapping any of them goes to
// its page, where the tree picks up in the same place
const Taxonomy = ( {
  taxon: currentTaxon,
  hideNavButtons,
  selectableForExplore,
  tree,
  getRowPositions,
  isLoading,
  onLayout,
  onRetry,
  setRowRef,
}: Props ) => {
  const navigation = useNavigation<
    NoBottomTabStackScreenProps<"TaxonDetails">["navigation"] &
    TabStackScreenProps<"TaxonDetails">["navigation"]
  >( );
  const { t } = useTranslation( );
  const currentUser = useCurrentUser( );
  const [showAllRanks, setShowAllRanks] = useState( tree?.showAllRanks ?? false );
  const [filter, setFilter] = useState<TaxonTreeFilter>( tree?.filter ?? "all" );
  // null when it couldn't be found, say without permission
  const [nearbyLocation, setNearbyLocation] = useState<NearbyLocation | null | undefined>(
    tree?.nearbyLocation,
  );

  const chooseFilter = async ( newFilter: TaxonTreeFilter ) => {
    setFilter( newFilter );
    if ( newFilter !== "nearby" || nearbyLocation ) return;
    setNearbyLocation( undefined );
    const location = await fetchCoarseUserLocation( );
    setNearbyLocation( location && {
      latitude: roundCoordinate( location.latitude ),
      longitude: roundCoordinate( location.longitude ),
    } );
  };

  const ancestors = ( currentTaxon.ancestors ?? [] ).filter(
    ( { id } ) => id !== currentTaxon.id,
  );
  const minorRankCount = ancestors.filter( isMinorRank ).length;
  const shownAncestors = ancestors.filter( step => showAllRanks || !isMinorRank( step ) );

  // Without a location there's nothing to filter by, so everything shows, under a note saying so
  const locationUnavailable = filter === "nearby" && nearbyLocation === null;

  const activeFilter = locationUnavailable
    ? "all"
    : filter;

  const { children } = currentTaxon;

  const goToTaxon = ( taxonId: number ) => {
    const lineage = [...ancestors, currentTaxon];
    const index = lineage.findIndex( ( { id } ) => id === taxonId );
    const taxon = index >= 0
      ? lineage[index]
      : children?.find( ( { id } ) => id === taxonId );
    navigation.push( "TaxonDetails", {
      id: taxonId,
      hideNavButtons,
      usesVision: false,
      selectableForExplore,
      ...( taxon && {
        taxonTree: {
          taxon: toTreeStep( taxon ),
          ancestors: ( index >= 0
            ? lineage.slice( 0, index )
            : lineage ).map( toTreeStep ),
          // Not carried over without a location, or every page would look for one again
          filter: activeFilter,
          nearbyLocation: nearbyLocation ?? undefined,
          showAllRanks,
          rowPositions: getRowPositions?.( ) ?? {},
        },
      } ),
    } );
  };

  const renderChildren = ( ) => {
    if ( children?.length ) {
      return (
        <TaxonChildren
          currentUser={currentUser}
          filter={activeFilter}
          nearbyLocation={nearbyLocation ?? undefined}
          onPressTaxon={goToTaxon}
          setRowRef={setRowRef}
          taxa={children}
          taxonId={currentTaxon.id}
        />
      );
    }
    if ( isLoading ) {
      return <View className="py-3 items-start"><ActivityIndicator size={20} /></View>;
    }
    return onRetry && (
      <Pressable accessibilityRole="button" className="py-3" onPress={onRetry}>
        <Body3>{t( "Couldnt-load-these-taxa-Tap-to-try-again" )}</Body3>
      </Pressable>
    );
  };

  const filterOptions: { id: TaxonTreeFilter; label: string }[] = [
    { id: "all", label: t( "All" ) },
    ...( currentUser
      ? [{ id: "seen" as const, label: t( "Seen-by-you" ) }]
      : [] ),
    { id: "nearby", label: t( "Nearby" ) },
  ];

  return (
    <View className="mb-5" onLayout={onLayout}>
      <Heading4 className="my-3">
        {t( "TAXONOMY-header" )}
      </Heading4>
      <View className="flex-row flex-wrap gap-2 mb-2" accessibilityRole="radiogroup">
        {filterOptions.map( ( { id, label } ) => (
          <Pressable
            key={id}
            accessibilityRole="radio"
            accessibilityState={{ checked: filter === id }}
            className={classnames(
              "rounded-full border px-3 min-h-[36px] justify-center",
              filter === id
                ? "bg-inatGreen border-inatGreen"
                : "bg-white border-lightGray",
            )}
            onPress={( ) => chooseFilter( id )}
            testID={`Taxonomy.filter.${id}`}
          >
            <Body3 className={filter === id
              ? "text-white"
              : "text-darkGray"}
            >
              {label}
            </Body3>
          </Pressable>
        ) )}
      </View>
      {locationUnavailable && (
        <Body3 className="mb-2">{t( "Your-location-is-needed-to-show-whats-nearby" )}</Body3>
      )}
      {minorRankCount > 0 && (
        <Pressable
          accessibilityRole="button"
          className="py-2 self-start"
          onPress={( ) => setShowAllRanks( !showAllRanks )}
        >
          <Body3 className="underline">
            {showAllRanks
              ? t( "Show-main-ranks-only" )
              : t( "Show-X-more-ranks", { count: minorRankCount } )}
          </Body3>
        </Pressable>
      )}
      {[...shownAncestors, currentTaxon].map( step => (
        <TaxonTreeRow
          key={step.id}
          currentUser={currentUser}
          isCurrentTaxon={step.id === currentTaxon.id}
          onPressTaxon={goToTaxon}
          setRowRef={setRowRef}
          taxon={step}
        />
      ) )}
      {renderChildren( )}
      <Button
        className="mt-3"
        onPress={( ) => navigation.push( "CompareTaxa", {
          taxonIds: [currentTaxon.id],
          hideNavButtons,
          selectableForExplore,
        } )}
        text={t( "COMPARE-WITH-ANOTHER-TAXON" )}
      />
    </View>
  );
};

export default Taxonomy;
