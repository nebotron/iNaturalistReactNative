import classnames from "classnames";
import {
  INatIcon,
  PressableWithDebounce,
} from "components/SharedComponents";
import CachedImage from "components/SharedComponents/CachedImage";
import { Text, View } from "components/styledComponents";
import type { TFunction } from "i18next";
import React from "react";
import { PixelRatio } from "react-native";
import type { UserPojo } from "realmModels/User";
import { accessibleTaxonName, generateTaxonPieces } from "sharedHelpers/taxon";

import TaxonomyCommonName from "./TaxonomyCommonName";
import TaxonomyScientificName from "./TaxonomyScientificName";

interface Props {
  currentUser: UserPojo | null;
  isChild?: boolean;
  isCurrentTaxon?: boolean;
  navigateToTaxonDetails: ( _taxonId: number ) => void;
  scientificNameFirst?: boolean;
  showPhoto?: boolean;
  t: TFunction;
  taxon: {
    id: number;
    name?: string;
    preferred_common_name?: string;
    rank?: string;
    rank_level?: number;
    default_photo?: { url?: string | null } | null;
    // What a live Realm taxon calls it
    defaultPhoto?: { url?: string | null } | null;
  };
}

const PHOTO_SIZE = 36;
const PHOTO_STYLE = { width: PHOTO_SIZE, height: PHOTO_SIZE };

const TaxonomyTaxon = ( {
  currentUser,
  isChild,
  isCurrentTaxon,
  navigateToTaxonDetails,
  scientificNameFirst,
  showPhoto,
  t,
  taxon,
}: Props ) => {
  const {
    commonName,
    scientificNamePieces,
    rankPiece,
    rankLevel,
    rank,
  } = generateTaxonPieces( taxon );
  const photoUrl = taxon.default_photo?.url || taxon.defaultPhoto?.url;
  const accessibleName = accessibleTaxonName( taxon, currentUser, t );
  const sciNameComponent = (
    <TaxonomyScientificName
      hasCommonName={!!commonName}
      isCurrentTaxon={isCurrentTaxon}
      rank={rank}
      rankLevel={rankLevel}
      rankPiece={rankPiece}
      scientificNameFirst={scientificNameFirst}
      scientificNamePieces={scientificNamePieces}
    />
  );
  const comNameComponent = (
    <TaxonomyCommonName commonName={commonName} isCurrentTaxon={isCurrentTaxon} />
  );

  return (
    <PressableWithDebounce
      accessibilityRole="link"
      className={classnames(
        "flex-row",
        showPhoto
          ? "items-center py-1.5 shrink grow min-h-[44px]"
          : "py-2",
      )}
      key={taxon.id}
      disabled={isCurrentTaxon}
      onPress={() => navigateToTaxonDetails( taxon.id )}
      accessibilityLabel={accessibleName}
      accessibilityState={{
        disabled: isCurrentTaxon,
      }}
      testID={`TaxonomyTaxon.${taxon.id}`}
    >
      {isChild && (
        <View className="mt-[2px] ml-2 mr-1">
          <INatIcon name="arrow-turn-down-right" size={11} />
        </View>
      )}
      {showPhoto && (
        <View
          className="mr-2 rounded-md overflow-hidden bg-lightGray"
          style={PHOTO_STYLE}
        >
          {!!photoUrl && (
            <CachedImage
              source={{ uri: photoUrl }}
              style={PHOTO_STYLE}
              maxPixelSize={PixelRatio.getPixelSizeForLayoutSize( PHOTO_SIZE )}
            />
          )}
        </View>
      )}
      <View className="flex-row flex-wrap shrink">
        <Text>
          {
            scientificNameFirst
              ? (
                <>
                  { sciNameComponent }
                  { " " }
                  { comNameComponent }
                </>
              )
              : (
                <>
                  { comNameComponent }
                  { " " }
                  { sciNameComponent }
                </>
              )
          }
        </Text>
      </View>
    </PressableWithDebounce>
  );
};

export default TaxonomyTaxon;
