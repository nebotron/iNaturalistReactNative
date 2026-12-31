import { copyFile, exists, mkdir } from "@dr.pogodin/react-native-fs";
import { photoUploadPath } from "appConstants/paths";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import {
  currentOriginalPath, isImportedOriginal, relativeOriginalPath,
} from "sharedHelpers/importedOriginalPaths";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import * as uuid from "uuid";

interface CropOriginalStorage {
  cropOriginalLocalFilePath?: string | null;
  cropX?: number | null;
  cropY?: number | null;
  cropW?: number | null;
  cropH?: number | null;
}

export interface GroupedPhotoCropMetadata {
  cropOriginalUri?: string;
  crop?: NormalizedCrop;
  // Exposure gain baked into the cropped file (1 = unchanged)
  brightness?: number;
}

export function savedNormalizedCrop(
  storage: CropOriginalStorage,
): NormalizedCrop | null {
  const {
    cropX, cropY, cropW, cropH,
  } = storage;
  if (
    cropX == null
    || cropY == null
    || cropW == null
    || cropH == null
  ) {
    return null;
  }

  return {
    x: cropX,
    y: cropY,
    w: cropW,
    h: cropH,
  };
}

export function normalizedCropToStorage(
  crop: NormalizedCrop,
): Pick<CropOriginalStorage, "cropX" | "cropY" | "cropW" | "cropH"> {
  return {
    cropX: crop.x,
    cropY: crop.y,
    cropW: crop.w,
    cropH: crop.h,
  };
}

const toLocalFilePath = ( uri: string ) => {
  const stripped = stripFilePrefix( uri );
  return relativeOriginalPath( stripped ) ?? stripped;
};

// The inverse of cropOriginalUriFromPath: turns the file:// uri of a preserved
// crop original back into the relative path we store ("photoUploads/..."), so it
// still resolves after an app update moves the container.
export function cropOriginalPathFromUri( uri?: string | null ): string | null {
  if ( !uri ) {
    return null;
  }
  return toLocalFilePath( uri );
}

// Where the untouched original of a photo about to be cropped is kept: the
// imported file itself when that's what is being cropped, else a copy.
export async function preserveCropOriginalPath(
  sourceUri: string,
  existingOriginalPath?: string | null,
): Promise<string> {
  if ( existingOriginalPath ) {
    const existingAbsolutePath = currentOriginalPath( existingOriginalPath )
      ?? stripFilePrefix( existingOriginalPath );
    if ( await exists( existingAbsolutePath ) ) {
      return existingOriginalPath;
    }
  }

  if ( isImportedOriginal( sourceUri ) ) return toLocalFilePath( sourceUri );

  await mkdir( photoUploadPath );
  const sourcePath = stripFilePrefix(
    sourceUri.startsWith( "/" )
      ? `file://${sourceUri}`
      : sourceUri,
  );
  // A GIF is only played, and only cropped as one, under its own extension
  const extension = isAnimatedImageUri( sourceUri )
    ? "gif"
    : "jpg";
  const destPath = `${photoUploadPath}/${uuid.v4()}-crop-original.${extension}`;
  await copyFile( sourcePath, destPath );
  return toLocalFilePath( destPath );
}

export function cropOriginalUriFromPath(
  cropOriginalLocalFilePath?: string | null,
): string | null {
  if ( !cropOriginalLocalFilePath ) {
    return null;
  }

  if ( cropOriginalLocalFilePath.startsWith( "file://" ) ) {
    return cropOriginalLocalFilePath;
  }

  if ( cropOriginalLocalFilePath.startsWith( "/" ) ) {
    return `file://${cropOriginalLocalFilePath}`;
  }

  return `file://${currentOriginalPath( cropOriginalLocalFilePath )
    ?? `${photoUploadPath}/${cropOriginalLocalFilePath}`}`;
}
