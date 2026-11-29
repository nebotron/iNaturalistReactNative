import { useRoute } from "@react-navigation/native";
import {
  TaxonResult,
  TaxonSearch,
} from "components/SharedComponents";
import type { NoBottomTabStackScreenProps, TabStackScreenProps } from "navigation/types";
import React, {
  useCallback,
  useState,
} from "react";
import { useTaxonSearch, useTranslation } from "sharedHooks";

import useNavigateWithTaxonSelected from "./hooks/useNavigateWithTaxonSelected";

const SuggestionsTaxonSearch = ( ) => {
  const [taxonQuery, setTaxonQuery] = useState( "" );
  const {
    taxa, isLoading, addRecentTaxon,
  } = useTaxonSearch( taxonQuery );
  const { t } = useTranslation( );
  const { params } = useRoute<
    NoBottomTabStackScreenProps<"SuggestionsTaxonSearch">["route"]
    | TabStackScreenProps<"SuggestionsTaxonSearch">["route"]
  >( );

  const navigateWithTaxonSelected = useNavigateWithTaxonSelected( { vision: false } );

  // An identification needs a taxon, so Unknown is only offered when setting
  // the observation's own taxon, not when adding an ID from ObsDetails
  const canChooseUnknown = params?.lastScreen !== "ObsDetails";
  const chooseUnknown = useCallback(
    ( ) => navigateWithTaxonSelected( undefined ),
    [navigateWithTaxonSelected],
  );

  const renderTaxonResult = useCallback( ( { item: taxon, index } ) => (
    <TaxonResult
      accessibilityHint={t( "Chooses-taxon" )}
      fetchRemote={false}
      first={index === 0}
      handleTaxonOrEditPress={() => {
        addRecentTaxon( taxon );
        navigateWithTaxonSelected( taxon );
      }}
      hideNavButtons
      taxon={taxon}
      testID={`Search.taxa.${taxon.id}`}
    />
  ), [addRecentTaxon, navigateWithTaxonSelected, t] );

  return (
    <TaxonSearch
      focusAfterTransition
      isLoading={isLoading}
      onSelectUnknown={canChooseUnknown
        ? chooseUnknown
        : undefined}
      query={taxonQuery}
      renderItem={renderTaxonResult}
      setQuery={setTaxonQuery}
      taxa={taxa}
    />
  );
};

export default SuggestionsTaxonSearch;
