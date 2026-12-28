import classnames from "classnames";
import {
  Body2,
  Body4,
  PressableWithDebounce,
} from "components/SharedComponents";
import CachedImage from "components/SharedComponents/CachedImage";
import { Text, View } from "components/styledComponents";
import type { TFunction } from "i18next";
import React from "react";
import { PixelRatio } from "react-native";
import Taxon from "realmModels/Taxon";
import type { UserPojo } from "realmModels/User";
import {
  accessibleTaxonName,
  generateTaxonPieces,
  translatedRank,
} from "sharedHelpers/taxon";

interface Props {
  currentUser: UserPojo | null;
  isCurrentTaxon?: boolean;
  navigateToTaxonDetails: ( _taxonId: number ) => void;
  scientificNameFirst?: boolean;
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
  isCurrentTaxon,
  navigateToTaxonDetails,
  scientificNameFirst,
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
  const italicize = rankLevel <= Taxon.SPECIES_LEVEL || rankLevel === Taxon.GENUS_LEVEL;
  const scientificName = scientificNamePieces?.map( ( piece, index ) => (
    <Text
      key={piece + String( index )}
      className={classnames( { italic: italicize && piece !== rankPiece } )}
    >
      {index === 0
        ? piece
        : ` ${piece}`}
    </Text>
  ) );
  const commonNameOnTop = !!commonName && !scientificNameFirst;
  const secondName = commonNameOnTop
    ? scientificName
    : commonName;

  return (
    <PressableWithDebounce
      accessibilityRole="link"
      className="flex-row items-center py-1.5 shrink grow min-h-[44px]"
      key={taxon.id}
      disabled={isCurrentTaxon}
      onPress={() => navigateToTaxonDetails( taxon.id )}
      accessibilityLabel={accessibleName}
      accessibilityState={{
        disabled: isCurrentTaxon,
      }}
      testID={`TaxonomyTaxon.${taxon.id}`}
    >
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
      <View className="shrink">
        <Body2
          className={classnames(
            "font-bold",
            isCurrentTaxon
              ? "text-accessibleGreen"
              : "underline",
          )}
        >
          {commonNameOnTop
            ? commonName
            : scientificName}
        </Body2>
        {( !!rank || !!secondName ) && (
          <Body4 className="mt-0.5" testID={`TaxonomyTaxon.${taxon.id}.rank`}>
            {!!rank && translatedRank( rank, t )}
            {!!rank && !!secondName && " · "}
            {secondName}
          </Body4>
        )}
      </View>
    </PressableWithDebounce>
  );
};

export default TaxonomyTaxon;
