import { NativeModules, Platform } from "react-native";
import { fileExtension } from "sharedHelpers/importedFileTypes";
import { log } from "sharedHelpers/logger";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";

const logger = log.extend( "cameraRaw" );

const RAW_EXTENSIONS = new Set( [
  "3fr", "arw", "cr2", "cr3", "crw", "dng", "erf", "iiq", "mrw", "nef", "nrw",
  "orf", "pef", "raf", "raw", "rw2", "rwl", "sr2", "srf", "srw",
] );

export const isCameraRawUri = ( pathOrUri?: string | null ): boolean => (
  RAW_EXTENSIONS.has( fileExtension( pathOrUri ) )
);

// Raw types that name only the camera's maker
const RAW_UTI_EXTENSIONS: Record<string, string> = {
  "com.adobe.raw-image": "dng",
  "com.fuji.raw-image": "raf",
  "com.nikon.raw-image": "nef",
  "com.olympus.raw-image": "orf",
  "com.panasonic.raw-image": "rw2",
  "com.pentax.raw-image": "pef",
};

// The file extension for a raw's uniform type identifier, such as cr3 for
// com.canon.cr3-raw-image. Null when it isn't a raw's.
export const rawExtensionOfUti = ( uti?: string ): string | null => {
  const type = uti?.toLowerCase( );
  if ( !type?.endsWith( "raw-image" ) ) return null;
  const named = type.match( /\.([^.]+)-raw-image$/ )?.[1];
  if ( named && RAW_EXTENSIONS.has( named ) ) return named;
  return RAW_UTI_EXTENSIONS[type] ?? "raw";
};

interface RawDecoder {
  ImageCropper?: {
    decodeRawToJpeg?: (
      inputPath: string,
      maxPixel: number,
      outputPath: string,
      sRGB: boolean,
    ) => Promise<{
      decoded: boolean;
      outputPath?: string;
      reason?: string;
      width?: number;
      height?: number;
      ms?: number;
    }>;
  };
}

// One line per outcome per session: whether iOS can decode this camera's raws
// decides what every imported photo is made of, and it does not change from
// one photo to the next.
const reportedRawDecodes = new Set<string>( );
const reportRawDecode = ( outcome: string ) => {
  const kind = outcome.split( ":" )[0].split( " " )[0];
  if ( reportedRawDecodes.has( kind ) ) return;
  reportedRawDecodes.add( kind );
  logger.info( `raw decode ${outcome}` );
};

// Develops a camera raw through Core Image into a JPEG at outPath, at most
// maxPixel on its longest side. Resolves the JPEG's path, or null when this
// device has no decoder for the file. In Display P3 unless sRGB is asked for,
// which looks right even where the color profile is ignored.
export const decodeRawToJpeg = async (
  pathOrUri: string,
  maxPixel: number,
  outPath: string,
  { sRGB = false }: { sRGB?: boolean } = {},
): Promise<string | null> => {
  const { ImageCropper } = NativeModules as RawDecoder;
  if ( Platform.OS !== "ios" || !ImageCropper?.decodeRawToJpeg ) return null;
  try {
    const result = await ImageCropper.decodeRawToJpeg(
      stripFilePrefix( pathOrUri ),
      maxPixel,
      outPath,
      sRGB,
    );
    if ( result?.decoded && result.outputPath ) {
      reportRawDecode( `decoded ${result.width}x${result.height} in ${result.ms}ms` );
      return result.outputPath;
    }
    reportRawDecode( `unavailable: ${result?.reason ?? "unknown"}` );
  } catch ( error ) {
    reportRawDecode( `failed: ${error}` );
  }
  return null;
};
