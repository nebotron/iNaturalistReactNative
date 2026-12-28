import { NativeModules } from "react-native";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "logSharedPhoto" );

interface NativeModulesWithInfo {
  ImageCropper?: {
    imageColorInfo?: ( inputPath: string ) => Promise<Record<string, unknown>>;
    photoAssetFormats?: ( phUri: string ) => Promise<string>;
  };
}

interface SharedPhoto {
  // The library photo the share was made from, or null for the uploaded copy
  libraryUri?: string | null;
  // The file the share started from, and the one it sent
  sourcePath: string;
  sentPath: string;
  // What was done to it in between
  developed: boolean;
  converted: boolean;
  cropped: boolean;
}

const libraryFormats = async ( uri?: string | null ) => {
  if ( !uri ) return "none, shared the uploaded copy";
  const { ImageCropper } = NativeModules as NativeModulesWithInfo;
  return uri.startsWith( "ph://" )
    ? ImageCropper?.photoAssetFormats?.( uri )
    : "a file kept by the app";
};

// Records what a photo is in the library and what was sent, to explain colors
// that look wrong in the app it was shared to. Formats only: nothing here
// identifies the photo.
const logSharedPhoto = async ( {
  libraryUri, sourcePath, sentPath, ...steps
}: SharedPhoto ): Promise<void> => {
  const { ImageCropper } = NativeModules as NativeModulesWithInfo;
  if ( !ImageCropper?.imageColorInfo ) return;
  const describe = ( path: string ) => ImageCropper.imageColorInfo?.( path )
    .then( info => JSON.stringify( info ) )
    .catch( error => String( error ) );
  try {
    const [library, source, sent] = await Promise.all( [
      libraryFormats( libraryUri ),
      describe( sourcePath ),
      describe( sentPath ),
    ] );
    logger.infoWithExtra( "share_photo", {
      ...steps, library, source, sent,
    } );
  } catch ( error ) {
    logger.error( "share_photo failed", error );
  }
};

export default logSharedPhoto;
