import {
  Body3,
  INatIconButton,
} from "components/SharedComponents";
import { View } from "components/styledComponents";
import React from "react";
import type { UserPojo } from "realmModels/User";
import { accessibleTaxonName } from "sharedHelpers/taxon";
import { useTranslation } from "sharedHooks";

import TaxonomyTaxon from "./TaxonomyTaxon";

const INDENT = 14;
// Past this many levels, deeper rows stop moving right so names keep room to be read
const MAX_INDENTED_DEPTH = 8;

const treeIndent = ( depth: number ) => Math.min( depth, MAX_INDENTED_DEPTH ) * INDENT;

export interface TreeTaxon {
  id: number;
  name?: string;
  preferred_common_name?: string;
  rank?: string;
  rank_level?: number;
  default_photo?: { url?: string | null } | null;
}

interface Props {
  countLabel?: string;
  currentUser: UserPojo | null;
  depth: number;
  expandable?: boolean;
  expanded?: boolean;
  onPressTaxon: ( taxonId: number ) => void;
  onToggle?: ( taxonId: number ) => void;
  taxon: TreeTaxon;
}

// One taxon in a tree: an arrow that opens what's in it right there, and its photo and name,
// which go wherever onPressTaxon takes them
const TaxonTreeRow = ( {
  countLabel,
  currentUser,
  depth,
  expandable = false,
  expanded = false,
  onPressTaxon,
  onToggle,
  taxon,
}: Props ) => {
  const { t } = useTranslation( );
  const accessibleName = accessibleTaxonName( taxon, currentUser, t );

  return (
    <View
      className="flex-row items-center"
      style={{ paddingLeft: treeIndent( depth ) }}
      testID={`TaxonTreeRow.${taxon.id}`}
    >
      {expandable
        ? (
          <View
            // The button takes up less than its touch area so names line up near it
            className="w-[30px] items-center"
          >
            <INatIconButton
              icon={expanded
                ? "caret-up"
                : "caret-down"}
              size={11}
              width={44}
              height={44}
              onPress={( ) => onToggle?.( taxon.id )}
              accessibilityLabel={expanded
                ? t( "Hide-taxa-in-taxon", { taxon: accessibleName } )
                : t( "Show-taxa-in-taxon", { taxon: accessibleName } )}
              testID={`TaxonTreeRow.${taxon.id}.toggle`}
            />
          </View>
        )
        : <View className="w-[30px]" />}
      <TaxonomyTaxon
        currentUser={currentUser}
        navigateToTaxonDetails={onPressTaxon}
        scientificNameFirst={currentUser?.prefers_scientific_name_first}
        showPhoto
        t={t}
        taxon={taxon}
      />
      {!!countLabel && <Body3 className="ml-2">{countLabel}</Body3>}
    </View>
  );
};

export default TaxonTreeRow;
