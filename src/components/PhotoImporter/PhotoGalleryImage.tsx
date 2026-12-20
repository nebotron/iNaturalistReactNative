import type { PhotoIdentifier } from "@react-native-camera-roll/camera-roll";
import DevicePhotoImage from "components/PhotoImporter/DevicePhotoImage";
import DuplicateUploadBadge from
  "components/SharedComponents/DuplicateUploadBadge/DuplicateUploadBadge";
import { View } from "components/styledComponents";
import React, { memo, useCallback } from "react";
import type { ViewStyle } from "react-native";
import { Text } from "react-native";
import { useTranslation } from "sharedHooks";

type PhotoNode = PhotoIdentifier["node"];

interface Props {
  node: PhotoNode;
  selectionKey: string;
  selected: boolean;
  imported: boolean;
  isVideo: boolean;
  cellWidth: number;
  gridItemStyle: ViewStyle;
  onPress: ( node: PhotoNode ) => void;
}

const PhotoGalleryImage = ( {
  node,
  selectionKey,
  selected,
  imported,
  isVideo,
  cellWidth,
  gridItemStyle,
  onPress,
}: Props ) => {
  const { t } = useTranslation( );
  const handlePress = useCallback( ( ) => onPress( node ), [node, onPress] );

  return (
    <DevicePhotoImage
      uri={node.image.uri}
      cellWidth={cellWidth}
      style={gridItemStyle}
      selectable
      selected={selected}
      onPress={handlePress}
      testID={`PhotoGallery.${selectionKey}`}
    >
      {isVideo && (
        <View className="absolute bottom-1 right-1 z-10 bg-black/60 px-1 rounded">
          { /* eslint-disable-next-line react-native/no-inline-styles */ }
          <Text style={{ color: "white", fontSize: 10 }}>{t( "GIF-badge" )}</Text>
        </View>
      )}
      {imported && (
        <DuplicateUploadBadge
          accessibilityLabel={t( "Duplicate-photo-indicator" )}
          className="absolute top-2 left-2 z-10"
          size={20}
          testID={`PhotoGallery.imported.${selectionKey}`}
        />
      )}
    </DevicePhotoImage>
  );
};

// Memoized: an import running behind the crop editor updates the picker once
// per photo, and every update used to re-render every visible cell (13% of
// the JS samples on ImageCropEditor in build 1215).
export default memo( PhotoGalleryImage );
