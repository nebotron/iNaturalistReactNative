import classnames from "classnames";
import {
  ActivityIndicator, Body2, Body4, INatIcon, OfflineNotice,
} from "components/SharedComponents";
import CachedImage from "components/SharedComponents/CachedImage";
import { Pressable, View } from "components/styledComponents";
import React, { useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Photo from "realmModels/Photo";
import { useTranslation } from "sharedHooks";
import colors from "styles/tailwindColors";

export interface MediaPhotoItem {
  id: number;
  url: string;
  localFilePath: string;
  attribution: string;
  hidden: boolean;
}

interface Props {
  photo: MediaPhotoItem;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}

const PhotoContainer = ( { photo, onPress, style }: Props ) => {
  const { t } = useTranslation( );
  const [loadSuccess, setLoadSuccess] = useState<boolean | null>( null );

  if ( photo.hidden ) {
    return (
      <View className="p-4 justify-center items-center h-72 w-screen">
        <View className="flex-row justify-center mb-2 gap-x-2">
          <INatIcon name="private" size={18} color={colors.white} />
          <Body2 className="text-white">{t( "Content-Hidden" )}</Body2>
        </View>
        <Body4 className="text-white text-center italic">
          {t( "This-image-was-hidden-for-violating-community-guidelines-or-terms" )}
        </Body4>
      </View>
    );
  }

  // Through CachedImage, so the photo comes from the disk cache the
  // observation grids fill and still shows offline. A local file comes first
  // when there is one; otherwise the large size, with CachedImage drawing any
  // smaller cached size meanwhile (or instead, when offline).
  const uri = Photo.getLocalPhotoUri( photo.localFilePath )
    || Photo.displayLargePhoto( photo.url );

  const image = (
    <CachedImage
      testID="ObsMedia.photo"
      source={uri
        ? { uri }
        : null}
      className={classnames(
        "h-72",
        "w-screen",
        loadSuccess === false && "hidden",
      )}
      style={style}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
      onLoad={( ) => {
        setLoadSuccess( true );
      }}
      onError={( { placeholderShown } ) => {
        setLoadSuccess( placeholderShown );
      }}
    />
  );

  const renderLoadingIndicator = ( ) => {
    if ( loadSuccess === null ) {
      return (
        <ActivityIndicator className="absolute" />
      );
    }
    return null;
  };

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityHint={t( "View-photo" )}
      className="justify-center items-center"
      accessibilityLabel={photo.attribution}
    >
      {renderLoadingIndicator( )}
      {image}
      {loadSuccess === false && (
        <View className={classnames(
          "h-72",
          "w-screen",
        )}
        >
          <OfflineNotice
            onPress={( ) => setLoadSuccess( null )}
            color="white"
          />
        </View>
      )}
    </Pressable>
  );
};

export default PhotoContainer;
