import classnames from "classnames";
import { CachedImage, INatIcon } from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import React, { useCallback, useMemo } from "react";
import {
  FlatList,
} from "react-native";
import DraggableFlatList, { ScaleDecorator } from "react-native-draggable-flatlist";
import Photo from "realmModels/Photo";
import useTranslation from "sharedHooks/useTranslation";

import { OVERLAY_SHADOW } from "./OverlayIconButton";

interface Props {
  editable?: boolean;
  isLargeScreen?: boolean;
  onReorderPhotos?: Function;
  photos: {
    id?: number;
    url: string;
    localFilePath?: string;
    attribution?: string;
    licenseCode?: string;
  }[];
  scrollToIndex: Function;
  selectedMediaIndex?: number;
  sounds?: {
    file_url: string;
  }[];
}

const SMALL_ITEM_CLASS = "rounded-sm w-[42px] h-[42px] mx-[6px] my-[12px]";
const LARGE_ITEM_CLASS = "rounded-md w-[83px] h-[83px] mx-[10px] my-[20px]";

// The row's height, from the item classes above, so whatever is drawn over
// the photo can sit just above it
export const mediaSelectorHeight = ( isLargeScreen?: boolean ) => ( isLargeScreen
  ? 83 + 20 * 2
  : 42 + 12 * 2 );

const MediaSelector = ( {
  editable = false,
  isLargeScreen,
  onReorderPhotos,
  photos,
  scrollToIndex,
  selectedMediaIndex,
  sounds = [],
}: Props ) => {
  const { t } = useTranslation( );
  const itemClass = isLargeScreen
    ? LARGE_ITEM_CLASS
    : SMALL_ITEM_CLASS;

  const photoUris = useMemo(
    ( ) => photos
      .map( photo => Photo.displayLocalOrRemoteSquarePhoto( photo ) )
      .filter( Boolean ),
    [photos],
  );

  const items = useMemo( ( ) => [
    ...photos.map( photo => ( { ...photo, type: "photo" } ) ),
    ...sounds.map( sound => ( { ...sound, type: "sound" } ) ),
  ], [photos, sounds] );

  const renderSoundFooter = useCallback( ( ) => {
    if ( sounds.length === 0 ) {
      return null;
    }

    return (
      <View className="flex-row">
        {sounds.map( ( sound, index ) => {
          const mediaIndex = photos.length + index;
          return (
            <View key={sound.file_url} style={OVERLAY_SHADOW}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t( "Sound" )}
                onPress={( ) => scrollToIndex( mediaIndex )}
                className={classnames(
                  "overflow-hidden",
                  {
                    "border border-white border-[3px]": selectedMediaIndex === mediaIndex,
                  },
                  itemClass,
                )}
              >
                <View className="w-full h-full bg-darkGray items-center justify-center">
                  <INatIcon
                    name="sound-outline"
                    color="white"
                    size={26}
                  />
                </View>
              </Pressable>
            </View>
          );
        } )}
      </View>
    );
  }, [
    itemClass,
    photos.length,
    t,
    scrollToIndex,
    selectedMediaIndex,
    sounds,
  ] );

  // Drawn over the photo, so each thumbnail gets a shadow; on its own view
  // because the thumbnail's overflow-hidden would clip it
  const renderMediaItem = useCallback( ( { item, index } ) => (
    <View style={OVERLAY_SHADOW}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.type === "photo"
          ? t( "View-photo" )
          : t( "View-sound" )}
        onPress={( ) => scrollToIndex( index )}
        className={classnames(
          "overflow-hidden",
          {
            "border border-white border-[3px]": selectedMediaIndex === index,
          },
          itemClass,
        )}
      >
        {
          item.type === "photo"
            ? (
              <CachedImage
                source={{ uri: Photo.displayLocalOrRemoteSquarePhoto( item ) }}
                className="w-full h-full"
              />
            )
            : (
              <View className="w-full h-full bg-darkGray items-center justify-center">
                <INatIcon
                  name="sound-outline"
                  color="white"
                  size={26}
                />
              </View>
            )
        }
      </Pressable>
    </View>
  ), [
    itemClass,
    scrollToIndex,
    selectedMediaIndex,
    t,
  ] );

  const renderDraggablePhoto = useCallback( ( { item: photoUri, drag } ) => {
    const index = photoUris.indexOf( photoUri );

    return (
      <ScaleDecorator>
        <View style={OVERLAY_SHADOW}>
          <Pressable
            onLongPress={drag}
            accessibilityRole="button"
            accessibilityLabel={t( "Select-or-drag-media" )}
            onPress={( ) => scrollToIndex( index )}
            className={classnames(
              "overflow-hidden",
              {
                "border border-white border-[3px]": selectedMediaIndex === index,
              },
              itemClass,
            )}
            testID={`MediaSelector.${photoUri}`}
          >
            <CachedImage
              source={{ uri: photoUri }}
              className="w-full h-full"
            />
          </Pressable>
        </View>
      </ScaleDecorator>
    );
  }, [
    itemClass,
    photoUris,
    scrollToIndex,
    selectedMediaIndex,
    t,
  ] );

  const canReorderPhotos = editable
    && !!onReorderPhotos
    && photoUris.length > 1;

  if ( canReorderPhotos ) {
    return (
      <View>
        <DraggableFlatList
          testID="MediaSelector.DraggableFlatList"
          horizontal
          data={photoUris}
          keyExtractor={photoUri => photoUri}
          renderItem={renderDraggablePhoto}
          onDragEnd={onReorderPhotos}
          ListFooterComponent={renderSoundFooter}
        />
      </View>
    );
  }

  return (
    <View>
      <FlatList
        testID="MediaSelector.FlatList"
        data={items}
        keyExtractor={( item, index ) => item.url || item.file_url || `media-${index}`}
        renderItem={renderMediaItem}
        horizontal
      />
    </View>
  );
};

export default MediaSelector;
