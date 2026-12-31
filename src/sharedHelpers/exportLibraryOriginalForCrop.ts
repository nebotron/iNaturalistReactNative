import { mkdir } from "@dr.pogodin/react-native-fs";
import { cropSourcesPath } from "appConstants/paths";
import type { NoteCropOrigin } from "sharedHelpers/ensureLocalImageForCrop";
import fileExists from "sharedHelpers/fileExists";
import { copyLibraryOriginal } from "sharedHelpers/findLibraryOriginal";
import { normalizeDevicePhotoUri } from "sharedHelpers/getOriginalDevicePhotoUri";
import imageFileSize from "sharedHelpers/imageFileSize";
import { readableUriForDevicePhoto } from "sharedHelpers/usbStaging";
import * as uuid from "uuid";

// An original offloaded to iCloud can take minutes to download, or to fail
// offline, with the cropper on its spinner the whole time.
const EXPORT_TIMEOUT_MS = 20_000;

// How far apart two copies of one photo's aspect ratios can be from rounding
const ASPECT_TOLERANCE = 0.02;

const sameFrame = async ( uri: string, otherUri: string ): Promise<boolean> => {
  const [size, otherSize] = await Promise.all( [
    imageFileSize( uri ),
    imageFileSize( otherUri ),
  ] );
  if ( !size || !otherSize ) return false;
  const ratio = ( size.w / size.h ) / ( otherSize.w / otherSize.h );
  return Math.abs( ratio - 1 ) < ASPECT_TOLERANCE;
};

// A full-resolution copy, in cropSourcesPath, of the photo an observation photo
// was imported from, for the crop editor to crop in place of the upload-sized
// one the observation keeps. Null when it's no longer in the photo library, or
// can't be had in time.
// framedOnUri: the file a saved crop was framed on, if there is one. The crop is
// stored as fractions of that file, so an original of another shape is no use.
const exportLibraryOriginalForCrop = async (
  originalDevicePhotoUri?: string | null,
  framedOnUri?: string | null,
  noteOrigin?: NoteCropOrigin,
): Promise<string | null> => {
  const deviceUri = normalizeDevicePhotoUri( originalDevicePhotoUri );
  if ( !deviceUri ) return null;
  await mkdir( cropSourcesPath );
  const id = uuid.v4( );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const path = await Promise.race( [
    copyLibraryOriginal(
      { uuid: id, deviceUri: readableUriForDevicePhoto( deviceUri ) },
      `${cropSourcesPath}/${id}`,
      noteOrigin,
    ),
    new Promise<null>( resolve => {
      timer = setTimeout( ( ) => {
        noteOrigin?.( "libraryFailed" );
        resolve( null );
      }, EXPORT_TIMEOUT_MS );
    } ),
  ] ).finally( ( ) => clearTimeout( timer ) );
  if ( !path ) return null;
  const uri = `file://${path}`;
  if ( await fileExists( framedOnUri ) && !( await sameFrame( uri, framedOnUri as string ) ) ) {
    return null;
  }
  return uri;
};

export default exportLibraryOriginalForCrop;
