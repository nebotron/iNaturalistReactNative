import {
  CommonActions,
  useNavigation,
  useNavigationState,
  useRoute,
} from "@react-navigation/native";
import {
  Button,
  TaxonResult,
  TaxonSearch,
} from "components/SharedComponents";
import useObservationBeforeTaxa from "components/TaxonDetails/useObservationBeforeTaxa";
import type { NoBottomTabStackScreenProps, TabStackScreenProps } from "navigation/types";
import React, { useState } from "react";
import type { ListRenderItem } from "react-native";
import { Keyboard } from "react-native";
import type { RealmTaxon } from "realmModels/types";
import { useTaxonSearch, useTranslation } from "sharedHooks";

import TaxaComparison from "./TaxaComparison";

// How two or more taxa are related, as a tree. Opens as a search for the second one, and
// again on top of the tree for each one added after that
const CompareTaxa = ( ) => {
  const { t } = useTranslation( );
  const navigation = useNavigation<
    NoBottomTabStackScreenProps<"CompareTaxa">["navigation"] &
    TabStackScreenProps<"CompareTaxa">["navigation"]
  >( );
  const { key: routeKey, params } = useRoute<
    NoBottomTabStackScreenProps<"CompareTaxa">["route"] |
    TabStackScreenProps<"CompareTaxa">["route"]
  >( );
  const {
    taxonIds, addToRouteKey, hideNavButtons, selectableForExplore,
  } = params;
  const routes = useNavigationState( state => state.routes );
  const { observation } = useObservationBeforeTaxa( routes );
  const [taxonQuery, setTaxonQuery] = useState( "" );
  const { taxa, isLoading, addRecentTaxon } = useTaxonSearch( taxonQuery );

  if ( taxonIds.length > 1 && !addToRouteKey ) {
    return (
      <TaxaComparison
        navigateToTaxonDetails={id => navigation.push( "TaxonDetails", {
          id,
          hideNavButtons,
          usesVision: false,
          selectableForExplore,
        } )}
        onRemove={taxonIds.length > 2
          ? id => navigation.setParams( {
            taxonIds: taxonIds.filter( taxonId => taxonId !== id ),
          } )
          : undefined}
        observation={observation}
        taxonIds={taxonIds}
      >
        <Button
          className="mt-6"
          onPress={( ) => navigation.push( "CompareTaxa", {
            taxonIds,
            addToRouteKey: routeKey,
            hideNavButtons,
            selectableForExplore,
          } )}
          text={t( "COMPARE-WITH-ANOTHER-TAXON" )}
        />
      </TaxaComparison>
    );
  }

  const addTaxon = ( id: number ) => {
    const newParams = { taxonIds: [...taxonIds, id] };
    if ( !addToRouteKey ) {
      navigation.setParams( newParams );
      return;
    }
    navigation.dispatch( {
      ...CommonActions.setParams( newParams ),
      source: addToRouteKey,
    } );
    navigation.goBack( );
  };

  const renderTaxonResult: ListRenderItem<RealmTaxon> = ( { item: taxon, index } ) => (
    <TaxonResult
      accessibilityHint={t( "Shows-how-they-are-related" )}
      fetchRemote={false}
      first={index === 0}
      handleTaxonOrEditPress={( ) => {
        addRecentTaxon( taxon );
        Keyboard.dismiss( );
        addTaxon( taxon.id );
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
      taxa={( taxa as RealmTaxon[] ).filter( ( { id } ) => !taxonIds.includes( id ) )}
    />
  );
};

export default CompareTaxa;
