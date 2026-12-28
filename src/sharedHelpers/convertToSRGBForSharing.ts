import { NativeModules } from "react-native";
import { fileExtension } from "sharedHelpers/importedFileTypes";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "convertToSRGBForSharing" );

interface NativeModulesWithConvert {
  ImageCropper?: {
    convertToSRGBForSharing?: ( inputPath: string, outputPath: string ) => Promise<{
      converted: boolean;
      type?: string;
      profile?: string;
      depth?: number;
      exifColorSpace?: number;
    }>;
  };
}

// Some previews, iMessage's among them, ignore a photo's color profile, so one
// in another color space or in HDR looks flat there. Writes an sRGB JPEG of
// such a photo to outputPath and resolves its path, or null when the file is
// fine to share as it is or can't be converted.
const convertToSRGBForSharing = async (
  path: string,
  outputPath: string,
): Promise<string | null> => {
  const convert = ( NativeModules as NativeModulesWithConvert )
    .ImageCropper?.convertToSRGBForSharing;
  if ( !convert ) return null;
  try {
    const result = await convert( path, outputPath );
    // The only record of what kind of file a share sent
    logger.infoWithExtra( "share_photo_color", { file: fileExtension( path ), ...result } );
    return result.converted
      ? outputPath
      : null;
  } catch ( error ) {
    logger.error( "share_photo_color failed", error );
    return null;
  }
};

export default convertToSRGBForSharing;
