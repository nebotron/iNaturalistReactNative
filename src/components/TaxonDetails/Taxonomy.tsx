import { useNavigation } from "@react-navigation/native";
import { Button, Heading4 } from "components/SharedComponents";
import { View } from "components/styledComponents";
import type {
  NoBottomTabStackScreenProps,
  TabStackScreenProps,
  TaxonTreeStep,
} from "navigation/types";
import React from "react";
import type { View as RNView } from "react-native";
import { useCurrentUser, useTranslation } from "sharedHooks";

import TaxonomyTaxon from "./TaxonomyTaxon";

interface Props {
  taxon: TaxonTreeStep & {
    ancestors?: TaxonTreeStep[];
    children?: TaxonTreeStep[];
  };
  hideNavButtons?: boolean;
  selectableForExplore?: boolean;
  // Where each row is on the screen, by taxon id
  getRowPositions?: ( ) => Record<number, number>;
  onLayout?: ( ) => void;
  setRowRef?: ( taxonId: number, row: RNView | null ) => void;
}

// Only what a row shows, as plain data that can go in route params
const toTreeStep = ( taxon: TaxonTreeStep ): TaxonTreeStep => ( {
  id: taxon.id,
  name: taxon.name,
  preferred_common_name: taxon.preferred_common_name,
  rank: taxon.rank,
  rank_level: taxon.rank_level,
} );

const Taxonomy = ( {
  taxon: currentTaxon,
  hideNavButtons,
  selectableForExplore,
  getRowPositions,
  onLayout,
  setRowRef,
}: Props ) => {
  const navigation = useNavigation<
    NoBottomTabStackScreenProps<"TaxonDetails">["navigation"] &
    TabStackScreenProps<"TaxonDetails">["navigation"]
  >( );
  const { t } = useTranslation( );
  const currentUser = useCurrentUser( );

  // Offline, these can include the taxon itself
  const ancestors = ( currentTaxon.ancestors ?? [] ).filter(
    ( { id } ) => id !== currentTaxon.id,
  );
  const lineage = [...ancestors, currentTaxon];
  const children = currentTaxon.children ?? [];

  // The page opened shows the same tree in the same place, so it needs what's in this one
  const navigateToTaxonDetails = ( taxonId: number ) => {
    const index = lineage.findIndex( ( { id } ) => id === taxonId );
    const taxon = lineage[index] ?? children.find( ( { id } ) => id === taxonId );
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
          rowPositions: getRowPositions?.( ) ?? {},
        },
      } ),
    } );
  };

  const renderTaxon = ( taxon: TaxonTreeStep, isChild = false ) => (
    <View key={taxon.id} ref={row => setRowRef?.( taxon.id, row )}>
      <TaxonomyTaxon
        currentUser={currentUser}
        isChild={isChild}
        isCurrentTaxon={taxon.id === currentTaxon.id}
        navigateToTaxonDetails={navigateToTaxonDetails}
        scientificNameFirst={currentUser?.prefers_scientific_name_first}
        t={t}
        taxon={taxon}
      />
    </View>
  );

  return (
    <View className="mb-5" onLayout={onLayout}>
      <Heading4 className="my-3">
        {t( "TAXONOMY-header" )}
      </Heading4>
      {lineage.map( taxon => renderTaxon( taxon ) )}
      {children.map( child => renderTaxon( child, true ) )}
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
