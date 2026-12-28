import { fetchObservedTaxonomy } from "api/observations";
import type { TaxonChild } from "api/taxa";
import { sortTaxonChildren } from "api/taxa";
import {
  ActivityIndicator,
  Body3,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import type { NearbyLocation, TaxonTreeFilter } from "navigation/types";
import React, { useMemo, useState } from "react";
import type { View as RNView } from "react-native";
import type { UserPojo } from "realmModels/User";
import { DEFAULT_NEARBY_RADIUS_KM } from "sharedHelpers/nearbyRadius";
import { useAuthenticatedQuery, useTranslation } from "sharedHooks";

import TaxonTreeRow from "./TaxonTreeRow";

// Some genera hold hundreds of species and this isn't in a virtualized list, so they come in
// batches
const CHILDREN_PER_BATCH = 20;

interface Props {
  currentUser: UserPojo | null;
  filter: TaxonTreeFilter;
  // Rounded, only once it's needed for the nearby filter and known
  nearbyLocation?: NearbyLocation;
  onPressTaxon: ( taxonId: number ) => void;
  setRowRef?: ( taxonId: number, row: RNView | null ) => void;
  taxa: TaxonChild[];
  taxonId: number;
}

const toIdSet = ( taxa: { id: number }[] | undefined ) => (
  Array.isArray( taxa )
    ? new Set( taxa.map( ( { id } ) => id ) )
    : undefined
);

// The taxa directly in a taxon, most observed first
const TaxonChildren = ( {
  currentUser, filter, nearbyLocation, onPressTaxon, setRowRef, taxa, taxonId,
}: Props ) => {
  const { t } = useTranslation( );
  const [shownCount, setShownCount] = useState( CHILDREN_PER_BATCH );

  // Which of them the user has observed: marked, as well as filtered by
  const seenQuery = useAuthenticatedQuery(
    ["fetchObservedTaxonomy", "seen", taxonId, currentUser?.id],
    optsWithAuth => fetchObservedTaxonomy( {
      taxon_id: taxonId,
      user_id: currentUser?.id,
      fields: { id: true },
    }, optsWithAuth ),
    { enabled: !!currentUser },
  );
  const nearbyQuery = useAuthenticatedQuery(
    ["fetchObservedTaxonomy", "nearby", taxonId, nearbyLocation],
    optsWithAuth => fetchObservedTaxonomy( {
      taxon_id: taxonId,
      lat: nearbyLocation?.latitude,
      lng: nearbyLocation?.longitude,
      radius: DEFAULT_NEARBY_RADIUS_KM,
      fields: { id: true },
    }, optsWithAuth ),
    { enabled: filter === "nearby" && !!nearbyLocation },
  );
  const seenIds = useMemo( ( ) => toIdSet( seenQuery.data ), [seenQuery.data] );
  const nearbyIds = useMemo( ( ) => toIdSet( nearbyQuery.data ), [nearbyQuery.data] );
  const sortedTaxa = useMemo( ( ) => sortTaxonChildren( taxa ), [taxa] );

  const filterQuery = filter === "seen"
    ? seenQuery
    : nearbyQuery;
  const filterIds = filter === "seen"
    ? seenIds
    : nearbyIds;

  if ( filter !== "all" && !filterIds ) {
    return filterQuery.isError
      ? (
        <Pressable
          accessibilityRole="button"
          className="py-3"
          onPress={( ) => filterQuery.refetch( )}
        >
          <Body3>{t( "Couldnt-load-these-taxa-Tap-to-try-again" )}</Body3>
        </Pressable>
      )
      : <View className="py-3 items-start"><ActivityIndicator size={20} /></View>;
  }

  const filteredTaxa = filter === "all"
    ? sortedTaxa
    : sortedTaxa.filter( ( { id } ) => filterIds?.has( id ) );
  if ( filteredTaxa.length === 0 ) {
    return (
      <Body3 className="py-3">
        {filter === "seen"
          ? t( "You-havent-seen-any-others-here" )
          : t( "No-others-found-nearby" )}
      </Body3>
    );
  }

  const hiddenCount = filteredTaxa.length - shownCount;
  return (
    <>
      {filteredTaxa.slice( 0, shownCount ).map( child => (
        <TaxonTreeRow
          key={child.id}
          countLabel={child.observations_count
            ? t( "Intl-number", { val: child.observations_count } )
            : undefined}
          currentUser={currentUser}
          onPressTaxon={onPressTaxon}
          seen={seenIds?.has( child.id )}
          setRowRef={setRowRef}
          taxon={child}
        />
      ) )}
      {hiddenCount > 0 && (
        <Pressable
          accessibilityRole="button"
          className="py-3"
          onPress={( ) => setShownCount( count => count + CHILDREN_PER_BATCH )}
        >
          <Body3 className="underline">
            {t( "Show-X-more", { count: Math.min( hiddenCount, CHILDREN_PER_BATCH ) } )}
          </Body3>
        </Pressable>
      )}
    </>
  );
};

export default TaxonChildren;
