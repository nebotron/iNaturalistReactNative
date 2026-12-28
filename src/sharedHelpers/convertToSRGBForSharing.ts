import { NativeModules } from "react-native";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "convertToSRGBForSharing" );

interface NativeModulesWithConvert {
  ImageCropper?: {
    convertToSRGBForSharing?: ( inputPath: string, outputPath: string ) => Promise<{
      converted: boolean;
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
    const { converted } = await convert( path, outputPath );
    return converted
      ? outputPath
      : null;
  } catch ( error ) {
    logger.error( "share_photo_convert_failed", error );
    return null;
  }
};

export default convertToSRGBForSharing;
