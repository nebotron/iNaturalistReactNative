import { useNetInfo } from "@react-native-community/netinfo";
import {
  ActivityIndicator,
  Body1,
  Body2,
  OfflineNotice,
  ScrollViewWrapper,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import type { TreeTaxon } from "components/TaxonDetails/TaxonTreeRow";
import type { PropsWithChildren } from "react";
import React from "react";
import { taxonLineageIds } from "sharedHelpers/taxonomicSort";
import { closestSharedRank, sharedRankLabel } from "sharedHelpers/taxonRelationship";
import { isMinorRank } from "sharedHelpers/taxonTree";
import { useAuthenticatedQuery, useCurrentUser, useTranslation } from "sharedHooks";
import useTaxonNameParams from "sharedHooks/useTaxonNameParams";

import { growBranch, layOutCladogram } from "./cladogram";
import CladogramRow from "./CladogramRow";
import fetchComparison from "./fetchComparison";

interface Props extends PropsWithChildren {
  navigateToTaxonDetails: ( taxonId: number ) => void;
  // Missing when there are too few left to take one away
  onRemove?: ( taxonId: number ) => void;
  taxonIds: number[];
}

const MAX_STEP = 24;
// However many splits there are, names keep more than half of a small phone's width
const MAX_TREE_WIDTH = 120;

const TaxaComparison = ( {
  children, navigateToTaxonDetails, onRemove, taxonIds,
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
  const nameOf = ( { name, preferred_common_name: commonName }: TreeTaxon ) => (
    ( currentUser?.prefers_common_names !== false && commonName ) || name || ""
  );
  const root = growBranch( taxa.map( taxonLineageIds ) );
  const rows = layOutCladogram( root );

  const relationship = ( ) => {
    if ( root.isCompared ) {
      // One of them contains all the others, which only needs saying when there's one other
      const group = taxa.find( ( { id } ) => id === root.id );
      const others = taxa.filter( taxon => taxon !== group );
      return group && others.length === 1
        ? t( "Taxon-is-part-of-taxon", { taxon: nameOf( others[0] ), group: nameOf( group ) } )
        : null;
    }
    // Any two on different branches of the first split share only what all of them do
    const compared = rows.filter( ( { branch } ) => branch.isCompared );
    const [first, last] = [compared[0], compared[compared.length - 1]]
      .map( ( { branch } ) => taxa.find( ( { id } ) => id === branch.id ) );
    const sharedRank = first && last
      && closestSharedRank( first, last, id => taxaById.get( id )?.rank_level );
    return sharedRank
      ? sharedRankLabel( sharedRank, t )
      : t( "No-close-relationship" );
  };
  const headline = relationship( );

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
        {!!headline && (
          <Body1 className="text-center text-inatGreen mb-4" testID="TaxaComparison.headline">
            {headline}
          </Body1>
        )}
        {rows.map( row => (
          <CladogramRow
            key={row.branch.id ?? "root"}
            currentUser={currentUser}
            navigateToTaxonDetails={navigateToTaxonDetails}
            onRemove={onRemove}
            passedNames={passedNames( row.branch.passedIds )}
            row={row}
            step={step}
            taxon={row.branch.id === null
              ? undefined
              : taxaById.get( row.branch.id )}
            treeWidth={stepCount * step}
          />
        ) )}
        <Body2 className="mt-5">{t( "Tree-comes-from-classification" )}</Body2>
        {children}
      </View>
    </ScrollViewWrapper>
  );
};

export default TaxaComparison;
