import { useNetInfo } from "@react-native-community/netinfo";
import {
  ActivityIndicator,
  Body1,
  Body2,
  OfflineNotice,
  ScrollViewWrapper,
} from "components/SharedComponents";
import type { MapObservation } from "components/SharedComponents/Map/Map";
import { Pressable, View } from "components/styledComponents";
import type { TreeTaxon } from "components/TaxonDetails/TaxonTreeRow";
import type { PropsWithChildren } from "react";
import React from "react";
import { taxonDisplayName } from "sharedHelpers/taxon";
import { taxonLineageIds } from "sharedHelpers/taxonomicSort";
import { isMinorRank } from "sharedHelpers/taxonTree";
import { useAuthenticatedQuery, useCurrentUser, useTranslation } from "sharedHooks";
import useTaxonNameParams from "sharedHooks/useTaxonNameParams";

import { growBranch, layOutCladogram } from "./cladogram";
import CladogramRow from "./CladogramRow";
import fetchComparison from "./fetchComparison";
import RangeComparison from "./RangeComparison";

interface Props extends PropsWithChildren {
  navigateToTaxonDetails: ( taxonId: number ) => void;
  // Missing when there are too few left to take one away
  onRemove?: ( taxonId: number ) => void;
  // The one being identified, for the range map
  observation?: MapObservation | null;
  taxonIds: number[];
}

const MAX_STEP = 24;
// However many splits there are, names keep more than half of a small phone's width
const MAX_TREE_WIDTH = 120;

const TaxaComparison = ( {
  children, navigateToTaxonDetails, observation, onRemove, taxonIds,
}: Props ) => {
  const { t } = useTranslation( );
  const { isConnected } = useNetInfo( );
  const currentUser = useCurrentUser( );
  const nameParams = useTaxonNameParams( );
  const { data: comparison, isError, refetch } = useAuthenticatedQuery(
    ["fetchComparison", taxonIds, nameParams],
    optsWithAuth => fetchComparison( taxonIds, nameParams, optsWithAuth ),
  );

  if ( !comparison ) {
    if ( isConnected === false ) {
      return (
        <View className="flex-1 bg-white items-center justify-center">
          <OfflineNotice onPress={( ) => refetch( )} />
        </View>
      );
    }
    return (
      <View className="flex-1 bg-white items-center justify-center p-5">
        {isError
          ? (
            <Pressable accessibilityRole="button" onPress={( ) => refetch( )}>
              <Body1>{t( "Couldnt-load-these-taxa-Tap-to-try-again" )}</Body1>
            </Pressable>
          )
          : <ActivityIndicator />}
      </View>
    );
  }

  const { taxa, taxaById } = comparison;
  const nameOf = ( { name = "", preferred_common_name: preferredCommonName }: TreeTaxon ) => (
    taxonDisplayName( { name, preferredCommonName }, currentUser )
  );
  const rows = layOutCladogram( growBranch( taxa.map( taxonLineageIds ) ) );

  // One step before the first split, one after each, up to where the names start
  const stepCount = Math.max(
    ...rows.filter( ( { branch } ) => branch.children.length > 0 ).map( ( { depth } ) => depth ),
  ) + 2;
  const step = Math.min( MAX_STEP, MAX_TREE_WIDTH / stepCount );
  const passedNames = ( ids: number[] ) => ids
    .map( id => taxaById.get( id ) )
    .filter( ( taxon ): taxon is TreeTaxon => !!taxon && !isMinorRank( taxon ) )
    .map( nameOf )
    .join( " › " );

  return (
    <ScrollViewWrapper>
      <View className="px-4 pt-4 pb-10" testID="TaxaComparison">
        {rows.map( row => {
          const taxon = row.branch.id === null
            ? undefined
            : taxaById.get( row.branch.id );
          return (
            <CladogramRow
              key={row.branch.id ?? "root"}
              currentUser={currentUser}
              navigateToTaxonDetails={navigateToTaxonDetails}
              onRemove={onRemove}
              passedNames={passedNames( row.branch.passedIds )}
              row={row}
              step={step}
              taxon={taxon}
              treeWidth={stepCount * step}
            />
          );
        } )}
        <Body2 className="mt-5">{t( "Tree-comes-from-classification" )}</Body2>
        {children}
        <RangeComparison
          observation={observation}
          taxa={taxa.map( taxon => ( {
            id: taxon.id,
            name: nameOf( taxon ),
          } ) )}
        />
      </View>
    </ScrollViewWrapper>
  );
};

export default TaxaComparison;
