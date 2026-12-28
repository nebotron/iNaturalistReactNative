import { useNavigation } from "@react-navigation/native";
import type { TaxonChild } from "api/taxa";
import classnames from "classnames";
import {
  Body3,
  Button,
  Heading4,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import type { NoBottomTabStackScreenProps, TabStackScreenProps } from "navigation/types";
import React, { useState } from "react";
import fetchCoarseUserLocation from "sharedHelpers/fetchCoarseUserLocation";
import { isMinorRank } from "sharedHelpers/taxonTree";
import { useCurrentUser, useTranslation } from "sharedHooks";
import useTaxonNameParams from "sharedHooks/useTaxonNameParams";

import type { TaxonTreeFilter } from "./TaxonTreeNode";
import TaxonTreeNode from "./TaxonTreeNode";
import type { TreeTaxon } from "./TaxonTreeRow";

interface Props {
  taxon: TreeTaxon & {
    ancestors?: TreeTaxon[];
    children?: TaxonChild[];
  };
  hideNavButtons?: boolean;
  selectableForExplore?: boolean;
}

interface NearbyLocation { latitude: number; longitude: number }

// About 10 km, plenty for a search this wide, and it lets results be reused as the phone moves
const roundCoordinate = ( value: number ) => Math.round( value * 10 ) / 10;

const Taxonomy = ( { taxon: currentTaxon, hideNavButtons, selectableForExplore }: Props ) => {
  const navigation = useNavigation<
    NoBottomTabStackScreenProps<"TaxonDetails">["navigation"] &
    TabStackScreenProps<"TaxonDetails">["navigation"]
  >( );
  const { t } = useTranslation( );
  const currentUser = useCurrentUser( );
  const nameParams = useTaxonNameParams( );
  const [showAllRanks, setShowAllRanks] = useState( false );
  // What's in the current taxon shows from the start
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<number>>(
    ( ) => new Set( [currentTaxon.id] ),
  );
  const [filter, setFilter] = useState<TaxonTreeFilter>( "all" );
  // null when it couldn't be found, say without permission
  const [nearbyLocation, setNearbyLocation] = useState<NearbyLocation | null | undefined>( );

  const navigateToTaxonDetails = ( taxonId: number ) => (
    navigation.push( "TaxonDetails", {
      id: taxonId,
      hideNavButtons,
      usesVision: false,
      selectableForExplore,
    } )
  );

  const toggle = ( taxonId: number ) => setExpandedIds( previous => {
    const next = new Set( previous );
    if ( !next.delete( taxonId ) ) next.add( taxonId );
    return next;
  } );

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
  const lineage = [...ancestors, currentTaxon];
  const rootIndex = lineage.findIndex( ( step, index ) => (
    showAllRanks || index === lineage.length - 1 || !isMinorRank( step )
  ) );

  // Without a location there's nothing to filter by, so everything shows, under a note saying so
  const locationUnavailable = filter === "nearby" && nearbyLocation === null;

  const filterOptions: { id: TaxonTreeFilter; label: string }[] = [
    { id: "all", label: t( "All" ) },
    ...( currentUser
      ? [{ id: "seen" as const, label: t( "Seen-by-you" ) }]
      : [] ),
    { id: "nearby", label: t( "Nearby" ) },
  ];

  return (
    <View className="mb-5">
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
      <TaxonTreeNode
        key={lineage[rootIndex].id}
        context={{
          currentTaxonId: currentTaxon.id,
          currentTaxonChildren: currentTaxon.children,
          currentUser,
          expandedIds,
          filter: locationUnavailable
            ? "all"
            : filter,
          nameParams,
          nearbyLocation: nearbyLocation ?? undefined,
          navigateToTaxonDetails,
          onToggle: toggle,
          showAllRanks,
        }}
        depth={0}
        path={lineage.slice( rootIndex + 1 )}
        taxon={lineage[rootIndex]}
      />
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
