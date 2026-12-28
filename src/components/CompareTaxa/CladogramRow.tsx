import classnames from "classnames";
import {
  Body4,
  CachedImage,
  DisplayTaxonName,
  INatIconButton,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import type { TreeTaxon } from "components/TaxonDetails/TaxonTreeRow";
import React from "react";
import { PixelRatio } from "react-native";
import type { UserPojo } from "realmModels/User";
import { accessibleTaxonName } from "sharedHelpers/taxon";
import { useTranslation } from "sharedHooks";

import type { CladogramRow as Row } from "./cladogram";

const LINE_WIDTH = 2;
const DOT_SIZE = 8;
const PHOTO_SIZE = 36;
const PHOTO_STYLE = { width: PHOTO_SIZE, height: PHOTO_SIZE };

interface Props {
  currentUser: UserPojo | null;
  navigateToTaxonDetails: ( taxonId: number ) => void;
  // Missing when it can't be removed
  onRemove?: ( taxonId: number ) => void;
  // The groups on the branch leading here, e.g. "Birds › Hawks"
  passedNames: string;
  row: Row;
  // How far right each split is from the one before
  step: number;
  // Missing when the compared taxa have no group in common
  taxon?: TreeTaxon;
  // Where the branches of all the compared taxa end
  treeWidth: number;
}

// One compared taxon or shared group, with the part of the tree's lines that's beside it. The
// lines are sized by the row, so they meet the next row's however tall the text makes it
const CladogramRow = ( {
  currentUser,
  navigateToTaxonDetails,
  onRemove,
  passedNames,
  row,
  step,
  taxon,
  treeWidth,
}: Props ) => {
  const { t } = useTranslation( );
  const { branch, depth, lines } = row;
  const photoUrl = taxon?.default_photo?.url;
  const isTip = branch.children.length === 0;
  const splitX = ( splitDepth: number ) => ( splitDepth + 1 ) * step;
  const endX = isTip
    ? treeWidth
    : splitX( depth );

  return (
    <View
      className="flex-row items-center min-h-[44px]"
      style={{ paddingLeft: endX + DOT_SIZE }}
      testID={taxon && `CladogramRow.${taxon.id}`}
    >
      {lines.map( line => (
        <View
          key={line.depth}
          className={classnames(
            "absolute bg-inatGreen",
            line.top
              ? "top-0"
              : "top-1/2",
            line.bottom
              ? "bottom-0"
              : "bottom-1/2",
          )}
          style={{ left: splitX( line.depth ) - LINE_WIDTH / 2, width: LINE_WIDTH }}
        />
      ) )}
      {taxon && (
        <View
          className="absolute top-1/2 bg-inatGreen"
          style={{
            left: splitX( depth - 1 ) - LINE_WIDTH / 2,
            width: endX - splitX( depth - 1 ) + LINE_WIDTH / 2,
            height: LINE_WIDTH,
            marginTop: -LINE_WIDTH / 2,
          }}
        />
      )}
      {taxon && !isTip && (
        <View
          className="absolute top-1/2 bg-inatGreen rounded-full"
          style={{
            left: endX - DOT_SIZE / 2,
            width: DOT_SIZE,
            height: DOT_SIZE,
            marginTop: -DOT_SIZE / 2,
          }}
        />
      )}
      {taxon && (
        <View className="flex-1 py-1">
          {!!passedNames && (
            <Body4 testID={`CladogramRow.${taxon.id}.passed`}>{passedNames}</Body4>
          )}
          <Pressable
            accessibilityLabel={accessibleTaxonName( taxon, currentUser, t )}
            accessibilityRole="link"
            className="min-h-[44px] flex-row items-center"
            onPress={( ) => navigateToTaxonDetails( taxon.id )}
            testID={`CladogramRow.${taxon.id}.link`}
          >
            {branch.isCompared && (
              <View className="mr-2 rounded-md overflow-hidden bg-lightGray" style={PHOTO_STYLE}>
                {!!photoUrl && (
                  <CachedImage
                    maxPixelSize={PixelRatio.getPixelSizeForLayoutSize( PHOTO_SIZE )}
                    source={{ uri: photoUrl }}
                    style={PHOTO_STYLE}
                  />
                )}
              </View>
            )}
            <View className="shrink">
              <DisplayTaxonName
                prefersCommonNames={currentUser?.prefers_common_names}
                scientificNameFirst={currentUser?.prefers_scientific_name_first}
                small
                taxon={{
                  id: taxon.id,
                  name: taxon.name,
                  preferred_common_name: taxon.preferred_common_name,
                  rank: taxon.rank,
                  rank_level: taxon.rank_level,
                }}
              />
            </View>
          </Pressable>
        </View>
      )}
      {taxon && branch.isCompared && onRemove && (
        <INatIconButton
          accessibilityLabel={t( "Remove-taxon-from-comparison", {
            taxon: accessibleTaxonName( taxon, currentUser, t ),
          } )}
          height={44}
          icon="close"
          onPress={( ) => onRemove( taxon.id )}
          size={12}
          testID={`CladogramRow.${taxon.id}.remove`}
          width={44}
        />
      )}
    </View>
  );
};

export default CladogramRow;
