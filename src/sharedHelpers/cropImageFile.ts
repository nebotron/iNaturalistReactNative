import { mkdir } from "@dr.pogodin/react-native-fs";
import { UPLOAD_MAX_DIMENSION } from "appConstants/limits";
import { photoUploadPath } from "appConstants/paths";
import { NativeModules } from "react-native";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import { log } from "sharedHelpers/logger";
import { trackMemoryWork } from "sharedHelpers/memoryWatermark";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import pixelCropFromNormalizedCrop from "sharedHelpers/pixelCropBounds";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import * as uuid from "uuid";

const logger = log.extend( "cropImageFile" );

interface CropResult {
  path: string;
}

interface ImageCropperModule {
  cropImage: (
    inputPath: string,
    originX: number,
    originY: number,
    width: number,
    height: number,
    outputPath: string,
    // Exposure gain (2^stops) applied before the one encode: a gain in
    // linear light whose highlights roll off rather than clip, keeping hue
    // (exposureFilteredImage in ImageCropper.m). 1 leaves pixels as is.
    brightness: number,
    // Longest side of what is written; a larger crop is scaled down with a
    // high-quality filter before the one encode. 0 keeps the crop's own size.
    maxPixel: number,
  ) => Promise<CropResult>;
}

const { ImageCropper } = NativeModules as {
  ImageCropper?: ImageCropperModule;
};

const cropImageFile = async (
  imageUri: string,
  crop: NormalizedCrop,
  imageWidth: number,
  imageHeight: number,
  outputDir = photoUploadPath,
  // Exposure gain from the crop editor's brightness slider, baked into the
  // cropped file. 1 leaves the pixels untouched.
  brightness = 1,
  // Longest side written. Defaults to the upload size; 0 keeps the crop's
  // full resolution.
  // A crop within a few pixels of this is written at exactly this size, and a
  // larger one is scaled down to it in the same native pass, so the upload copy
  // is the crop file itself: one JPEG encode, never a second one on upload.
  maxSide = UPLOAD_MAX_DIMENSION,
  // Writes one still frame of a GIF, rather than a GIF of every frame
  still = false,
): Promise<string> => {
  if ( !ImageCropper?.cropImage ) {
    throw new Error( "ImageCropper native module is unavailable" );
  }

  await mkdir( outputDir );
  // The native side goes by this: asked for a .gif, it crops every frame
  const extension = isAnimatedImageUri( imageUri ) && !still
    ? "gif"
    : "jpg";
  const outputPath = `${outputDir}/${uuid.v4()}.${extension}`;
  const inputPath = stripFilePrefix( imageUri );

  const pixelCrop = pixelCropFromNormalizedCrop(
    crop,
    imageWidth,
    imageHeight,
    maxSide || undefined,
  );

  try {
    // Decodes the full original natively, so the memory log counts them
    const result = await trackMemoryWork( "cropImage", ImageCropper.cropImage(
      inputPath,
      pixelCrop.originX,
      pixelCrop.originY,
      pixelCrop.width,
      pixelCrop.height,
      outputPath,
      brightness,
      maxSide,
    ) );
    const croppedPath = result.path;
    // Native ImageCropper copies EXIF/metadata from the source image into the
    // cropped JPEG and updates dimension/orientation tags for the new size.
    return croppedPath.startsWith( "file://" )
      ? croppedPath
      : `file://${croppedPath}`;
  } catch ( error ) {
    // The crop the user framed is lost to a "Something went wrong" alert, so
    // this line is the only record of which photo it was.
    logger.errorWithExtra( "crop_failed", {
      source: imageUri,
      imageWidth,
      imageHeight,
      originX: pixelCrop.originX,
      originY: pixelCrop.originY,
      cropWidth: pixelCrop.width,
      cropHeight: pixelCrop.height,
      error: error instanceof Error
        ? error.message
        : String( error ),
    } );
    throw error;
  }
};

export default cropImageFile;
