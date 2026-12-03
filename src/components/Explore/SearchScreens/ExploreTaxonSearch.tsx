import type { ApiTaxon } from "api/types";
import type { ExploreTaxonFilter } from "components/Explore/helpers/taxonFilters";
import {
  normalizeTaxonFilters,
  toExploreTaxonFilterTaxon,
} from "components/Explore/helpers/taxonFilters";
import {
  SearchHeader,
  TaxonResult,
  TaxonSearch,
  ViewWrapper,
} from "components/SharedComponents";
import React, {
  useCallback,
  useState,
} from "react";
import type { ListRenderItem } from "react-native";
import type { RealmTaxon } from "realmModels/types";
import useTaxonSearch from "sharedHooks/useTaxonSearch";
import useTranslation from "sharedHooks/useTranslation";

interface Props {
  closeModal: ( ) => void;
  hideInfoButton?: boolean;
  onPressInfo?: ( taxon: RealmTaxon | ApiTaxon ) => void;
  // When provided, searching for "unknown" offers an Unknown row, which
  // finds observations without a taxon
  onSelectUnknown?: ( ) => void;
  taxonFilters?: ExploreTaxonFilter[];
  // Single-taxon pickers (project fields, Advanced Search) pass updateTaxon;
  // Explore's multi-taxon filter passes updateTaxonFilters
  updateTaxon?: ( taxon: RealmTaxon | null ) => void;
  updateTaxonFilters?: ( taxonFilters: ExploreTaxonFilter[] ) => void;
}

const ExploreTaxonSearch = ( {
  closeModal,
  hideInfoButton = false,
  onPressInfo,
  onSelectUnknown,
  taxonFilters = [],
  updateTaxon,
  updateTaxonFilters,
}: Props ) => {
  const { t } = useTranslation( );
  const [taxonQuery, setTaxonQuery] = useState( "" );

  const {
    taxa,
    isLoading,
    addRecentTaxon,
  } = useTaxonSearch( taxonQuery );

  const onTaxonSelected = useCallback( ( taxon: RealmTaxon ) => {
    addRecentTaxon( taxon );
    if ( updateTaxon ) {
      updateTaxon( taxon );
      closeModal( );
      return;
    }
    const alreadyAdded = taxonFilters.some( f => f.taxon.id === taxon.id );
    if ( !alreadyAdded ) {
      // A new taxon takes the include/exclude state of the last one in the list
      const exclude = taxonFilters.at( -1 )?.exclude ?? false;
      updateTaxonFilters?.( normalizeTaxonFilters( [
        ...taxonFilters,
        { taxon: toExploreTaxonFilterTaxon( taxon ), exclude },
      ] ) );
    }
    closeModal( );
  }, [addRecentTaxon, closeModal, taxonFilters, updateTaxon, updateTaxonFilters] );

  const resetTaxon = useCallback( ( ) => {
    updateTaxon?.( null );
    updateTaxonFilters?.( [] );
    closeModal( );
  }, [updateTaxon, updateTaxonFilters, closeModal] );

  const selectUnknown = useCallback( ( ) => {
    onSelectUnknown?.( );
    closeModal( );
  }, [onSelectUnknown, closeModal] );

  const getFilterForTaxon = useCallback( ( taxonId: number ) => (
    taxonFilters.find( filter => filter.taxon.id === taxonId )
  ), [taxonFilters] );

  const renderItem: ListRenderItem<RealmTaxon> = useCallback(
    ( { item: taxon, index } ) => (
      <TaxonResult
        first={index === 0}
        fetchRemote={false}
        handleTaxonOrEditPress={() => onTaxonSelected( taxon )}
        hideInfoButton={hideInfoButton}
        onPressInfo={onPressInfo}
        showCheckmark={!!getFilterForTaxon( taxon.id )}
        taxon={taxon}
        testID={`Search.taxa.${taxon.id}`}
      />
    ),
    [
      getFilterForTaxon,
      hideInfoButton,
      onPressInfo,
      onTaxonSelected,
    ],
  );

  return (
    <ViewWrapper>
      <SearchHeader
        onClose={closeModal}
        headerText={t( "SEARCH-TAXA" )}
        onReset={resetTaxon}
        testID="ExploreTaxonSearch.close"
      />
      <TaxonSearch
        isLoading={isLoading}
        onSelectUnknown={onSelectUnknown
          ? selectUnknown
          : undefined}
        query={taxonQuery}
        renderItem={renderItem}
        setQuery={setTaxonQuery}
        taxa={taxa}
        unknownAccessibilityHint={t( "Shows-observations-without-a-taxon" )}
      />
    </ViewWrapper>
  );
};

export default ExploreTaxonSearch;
