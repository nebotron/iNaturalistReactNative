import {
  CachedImage,
  INatIcon,
} from "components/SharedComponents";
import SoundPlayButton from "components/SharedComponents/SoundPlayButton";
import { View } from "components/styledComponents";
import React, { useState } from "react";
import { PixelRatio } from "react-native";
import type { StorageFile } from "sharedHelpers/storageFiles";
import { storageFileUri } from "sharedHelpers/storageFiles";

const THUMBNAIL_SIZE = 80;

interface Props {
  file: StorageFile;
}

// The image itself, a play button for a sound, or an icon for anything else
const StorageFileThumbnail = ( { file }: Props ) => {
  // By path, since the list reuses this view for other files
  const [failedPath, setFailedPath] = useState<string | null>( null );
  const { kind, path } = file;

  if ( kind === "image" && failedPath !== path ) {
    return (
      <CachedImage
        className="rounded-lg bg-lightGray"
        style={{ width: THUMBNAIL_SIZE, height: THUMBNAIL_SIZE }}
        source={{ uri: storageFileUri( file ) }}
        // Draws files with no extension, and at a bounded size
        fullResolution
        maxPixelSize={THUMBNAIL_SIZE * PixelRatio.get( )}
        onError={( ) => setFailedPath( path )}
        testID={`StorageFileThumbnail.image.${path}`}
      />
    );
  }
  return (
    <View
      className="rounded-lg bg-lightGray items-center justify-center"
      style={{ width: THUMBNAIL_SIZE, height: THUMBNAIL_SIZE }}
    >
      {kind === "sound"
        ? <SoundPlayButton uri={storageFileUri( file )} size={28} />
        : (
          <INatIcon
            name={kind === "image"
              ? "photos-outline"
              : "layers"}
            size={28}
          />
        )}
    </View>
  );
};

export default StorageFileThumbnail;
