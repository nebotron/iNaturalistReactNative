import { useNetInfo } from "@react-native-community/netinfo";
import {
  ActivityIndicator,
  Body1,
  Body2,
  Heading4,
  OfflineNotice,
  ScrollViewWrapper,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import type { TreeTaxon } from "components/TaxonDetails/TaxonTreeRow";
import TaxonTreeRow from "components/TaxonDetails/TaxonTreeRow";
import type { PropsWithChildren } from "react";
import React from "react";
import { closestSharedRank, sharedRankLabel } from "sharedHelpers/taxonRelationship";
import { isMinorRank } from "sharedHelpers/taxonTree";
import { useAuthenticatedQuery, useCurrentUser, useTranslation } from "sharedHooks";
import useTaxonNameParams from "sharedHooks/useTaxonNameParams";

import fetchComparison from "./fetchComparison";

interface Props extends PropsWithChildren {
  navigateToTaxonDetails: ( taxonId: number ) => void;
  otherTaxonId: number;
  taxonId: number;
}

// The last step always stays: it's the closest shared group, or the taxon being compared
const mainRanks = ( taxa: TreeTaxon[] ) => taxa.filter(
  ( taxon, index ) => index === taxa.length - 1 || !isMinorRank( taxon ),
);

const TaxaComparison = ( {
  children, navigateToTaxonDetails, otherTaxonId, taxonId,
}: Props ) => {
  const { t } = useTranslation( );
  const { isConnected } = useNetInfo( );
  const currentUser = useCurrentUser( );
  const nameParams = useTaxonNameParams( );
  const { data: comparison, isError, refetch } = useAuthenticatedQuery(
    ["fetchComparison", taxonId, otherTaxonId, nameParams],
    optsWithAuth => fetchComparison( taxonId, otherTaxonId, nameParams, optsWithAuth ),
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

  const {
    taxon, otherTaxon, shared, branch, otherBranch,
  } = comparison;
  const nameOf = ( { name, preferred_common_name: commonName }: TreeTaxon ) => (
    ( currentUser?.prefers_common_names !== false && commonName ) || name || ""
  );
  const rankLevels = new Map( shared.map( step => [step.id, step.rank_level] ) );
  const sharedRank = closestSharedRank( taxon, otherTaxon, id => rankLevels.get( id ) );

  // With nothing left of its own lineage, one of them contains the other
  let headline: string;
  if ( branch.length === 0 ) {
    headline = t( "Taxon-is-part-of-taxon", {
      taxon: nameOf( otherTaxon ), group: nameOf( taxon ),
    } );
  } else if ( otherBranch.length === 0 ) {
    headline = t( "Taxon-is-part-of-taxon", {
      taxon: nameOf( taxon ), group: nameOf( otherTaxon ),
    } );
  } else {
    headline = sharedRank
      ? sharedRankLabel( sharedRank, t )
      : t( "No-close-relationship" );
  }

  const sharedSteps = mainRanks( shared );
  const closestShared = sharedSteps[sharedSteps.length - 1];
  const renderStep = ( step: TreeTaxon, depth: number ) => (
    <TaxonTreeRow
      key={step.id}
      currentUser={currentUser}
      depth={depth}
      navigateToTaxonDetails={navigateToTaxonDetails}
      taxon={step}
    />
  );
  const branches = [mainRanks( branch ), mainRanks( otherBranch )]
    .filter( steps => steps.length > 0 );

  return (
    <ScrollViewWrapper>
      <View className="px-4 pt-4 pb-10" testID="TaxaComparison">
        <Body1 className="text-center">
          {t( "Taxon-and-taxon", { taxon1: nameOf( taxon ), taxon2: nameOf( otherTaxon ) } )}
        </Body1>
        <Body1 className="text-center text-inatGreen mt-2" testID="TaxaComparison.headline">
          {headline}
        </Body1>
        {closestShared && (
          <>
            <Heading4 className="mt-6 mb-2">{t( "WHAT-THEY-SHARE" )}</Heading4>
            {sharedSteps.map( ( step, index ) => renderStep( step, index ) )}
          </>
        )}
        {branches.length > 0 && (
          <Heading4 className="mt-6 mb-2">{t( "WHERE-THEY-SPLIT" )}</Heading4>
        )}
        {branches.map( steps => (
          <View
            key={steps[steps.length - 1].id}
            className="mb-3 border-l-2 border-inatGreen"
          >
            {steps.map( ( step, index ) => renderStep( step, index ) )}
          </View>
        ) )}
        <Body2 className="mt-3">{t( "Relationships-come-from-classification" )}</Body2>
        {children}
      </View>
    </ScrollViewWrapper>
  );
};

export default TaxaComparison;
