import { copyFile, mkdir } from "@dr.pogodin/react-native-fs";
import { photoLibraryPhotosPath, photoUploadPath } from "appConstants/paths";
import { Platform } from "react-native";
import { getBrightness, saveBrightness } from "sharedHelpers/brightnessLog";
import { isImportedOriginal } from "sharedHelpers/importedOriginalPaths";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import * as uuid from "uuid";

import type {
  GroupedMediaItem,
  GroupedMediaPhotoItem,
} from "./photoLibraryMediaHelpers";

const outputDirForUri = ( uri: string ) => {
  const path = stripFilePrefix( uri );
  if ( path.includes( "photoUploads/" ) ) {
    return photoUploadPath;
  }
  return photoLibraryPhotosPath;
};

const toCopiedUri = ( destPath: string, sourceUri: string ) => {
  if ( sourceUri.startsWith( "file://" ) || sourceUri.startsWith( "/" ) ) {
    return `file://${destPath}`;
  }
  return Platform.OS === "ios"
    ? `file://${destPath}`
    : destPath;
};

const copyMediaFile = async ( sourceUri: string ): Promise<string> => {
  const outputDir = outputDirForUri( sourceUri );
  await mkdir( outputDir );
  const sourcePath = stripFilePrefix(
    sourceUri.startsWith( "/" )
      ? `file://${sourceUri}`
      : sourceUri,
  );
  const extension = sourcePath.split( "." ).pop( ) || "jpg";
  const destPath = `${outputDir}/${uuid.v4()}.${extension}`;
  await copyFile( sourcePath, destPath );
  return toCopiedUri( destPath, sourceUri );
};

export const duplicateGroupedPhotoItem = async (
  photo: GroupedMediaPhotoItem,
): Promise<GroupedMediaPhotoItem> => {
  const newUri = await copyMediaFile( photo.image.uri );
  const brightness = getBrightness( photo.image.uri );
  if ( brightness !== null ) saveBrightness( newUri, brightness );
  let { cropOriginalUri } = photo.image;
  // An import's original is only ever read, so both photos can use it
  if ( cropOriginalUri && !isImportedOriginal( cropOriginalUri ) ) {
    cropOriginalUri = await copyMediaFile( cropOriginalUri );
  }

  return {
    ...photo,
    image: {
      ...photo.image,
      uri: newUri,
      // A photo of its own on screen, not the one it was copied from
      key: newUri,
      ...( cropOriginalUri
        ? { cropOriginalUri }
        : {}
      ),
      ...( photo.image.crop
        ? { crop: { ...photo.image.crop } }
        : {}
      ),
    },
  };
};

const duplicateGroupedMediaGroup = async (
  group: GroupedMediaItem,
): Promise<GroupedMediaItem> => {
  if ( group.photos?.length ) {
    const photos = await Promise.all(
      group.photos.map( photo => duplicateGroupedPhotoItem( photo ) ),
    );
    return { photos };
  }

  return group;
};

export const duplicateGroupedMediaGroups = (
  groups: GroupedMediaItem[],
): Promise<GroupedMediaItem[]> => Promise.all(
  groups.map( group => duplicateGroupedMediaGroup( group ) ),
);
