import { useNavigation, useRoute } from "@react-navigation/native";
import {
  Button,
  TaxonResult,
  TaxonSearch,
} from "components/SharedComponents";
import type { NoBottomTabStackScreenProps, TabStackScreenProps } from "navigation/types";
import React, { useState } from "react";
import type { ListRenderItem } from "react-native";
import { Keyboard } from "react-native";
import type { RealmTaxon } from "realmModels/types";
import { useTaxonSearch, useTranslation } from "sharedHooks";

import TaxaComparison from "./TaxaComparison";

// How two taxa are related. Opens as a search for the second one
const CompareTaxa = ( ) => {
  const { t } = useTranslation( );
  const navigation = useNavigation<
    NoBottomTabStackScreenProps<"CompareTaxa">["navigation"] &
    TabStackScreenProps<"CompareTaxa">["navigation"]
  >( );
  const { params } = useRoute<
    NoBottomTabStackScreenProps<"CompareTaxa">["route"] |
    TabStackScreenProps<"CompareTaxa">["route"]
  >( );
  const {
    taxonId, otherTaxonId, hideNavButtons, selectableForExplore,
  } = params;
  const [taxonQuery, setTaxonQuery] = useState( "" );
  const { taxa, isLoading, addRecentTaxon } = useTaxonSearch( taxonQuery );

  if ( otherTaxonId ) {
    return (
      <TaxaComparison
        navigateToTaxonDetails={id => navigation.push( "TaxonDetails", {
          id,
          hideNavButtons,
          usesVision: false,
          selectableForExplore,
        } )}
        otherTaxonId={otherTaxonId}
        taxonId={taxonId}
      >
        <Button
          className="mt-6"
          onPress={( ) => {
            setTaxonQuery( "" );
            navigation.setParams( { otherTaxonId: undefined } );
          }}
          text={t( "COMPARE-WITH-ANOTHER-TAXON" )}
        />
      </TaxaComparison>
    );
  }

  const renderTaxonResult: ListRenderItem<RealmTaxon> = ( { item: taxon, index } ) => (
    <TaxonResult
      accessibilityHint={t( "Shows-how-the-two-are-related" )}
      fetchRemote={false}
      first={index === 0}
      handleTaxonOrEditPress={( ) => {
        addRecentTaxon( taxon );
        Keyboard.dismiss( );
        navigation.setParams( { otherTaxonId: taxon.id } );
      }}
      hideInfoButton
      taxon={taxon}
      testID={`Search.taxa.${taxon.id}`}
    />
  );

  return (
    <TaxonSearch
      focusAfterTransition
      isLoading={isLoading}
      query={taxonQuery}
      renderItem={renderTaxonResult}
      setQuery={setTaxonQuery}
      taxa={( taxa as RealmTaxon[] ).filter( ( { id } ) => id !== taxonId )}
    />
  );
};

export default CompareTaxa;
