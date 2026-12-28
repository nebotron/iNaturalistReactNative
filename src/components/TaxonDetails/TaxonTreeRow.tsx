import {
  Body3,
  INatIcon,
  INatIconButton,
} from "components/SharedComponents";
import { View } from "components/styledComponents";
import React, { useCallback } from "react";
import type { View as RNView } from "react-native";
import type { UserPojo } from "realmModels/User";
import { accessibleTaxonName } from "sharedHelpers/taxon";
import { useTranslation } from "sharedHooks";
import colors from "styles/tailwindColors";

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
  // How far in to draw it. Left out, the row sits flush left
  depth?: number;
  expandable?: boolean;
  expanded?: boolean;
  isCurrentTaxon?: boolean;
  onPressTaxon: ( taxonId: number ) => void;
  // Left out where no row opens, which also leaves out the room for the arrows
  onToggle?: ( taxonId: number ) => void;
  seen?: boolean;
  setRowRef?: ( taxonId: number, row: RNView | null ) => void;
  taxon: TreeTaxon;
}

// One taxon in a tree: an arrow that opens what's in it right there, and its photo and name,
// which go wherever onPressTaxon takes them
const TaxonTreeRow = ( {
  countLabel,
  currentUser,
  depth = 0,
  expandable = false,
  expanded = false,
  isCurrentTaxon,
  onPressTaxon,
  onToggle,
  seen,
  setRowRef,
  taxon,
}: Props ) => {
  const { t } = useTranslation( );
  const accessibleName = accessibleTaxonName( taxon, currentUser, t );

  const { id } = taxon;
  const ref = useCallback(
    ( row: RNView | null ) => setRowRef?.( id, row ),
    [id, setRowRef],
  );

  return (
    <View
      ref={ref}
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
        : !!onToggle && <View className="w-[30px]" />}
      <TaxonomyTaxon
        currentUser={currentUser}
        isCurrentTaxon={isCurrentTaxon}
        navigateToTaxonDetails={onPressTaxon}
        scientificNameFirst={currentUser?.prefers_scientific_name_first}
        t={t}
        taxon={taxon}
      />
      {seen && (
        <View className="ml-2" accessible accessibilityLabel={t( "Seen-by-you" )}>
          <INatIcon name="checkmark-circle" size={16} color={colors.inatGreen} />
        </View>
      )}
      {!!countLabel && <Body3 className="ml-2">{countLabel}</Body3>}
    </View>
  );
};

export default TaxonTreeRow;
