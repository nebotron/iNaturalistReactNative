import type { PhotoIdentifier } from "@react-native-camera-roll/camera-roll";
import {
  CameraRoll,
  iosReadGalleryPermission,
} from "@react-native-camera-roll/camera-roll";
import { isVideoNode } from "components/PhotoImporter/helpers/videoImportHelpers";
import { Platform } from "react-native";
import type Realm from "realm";
import {
  getDevicePhotoUrisOnObservations,
  getPreviouslyUploadedDevicePhotoUrisSet,
} from "sharedHelpers/duplicateUploadedDevicePhotos";
import { normalizeDevicePhotoUri } from "sharedHelpers/getOriginalDevicePhotoUri";
import { clearCropSources, PRELOAD_LOOKAHEAD } from "sharedHelpers/imageCropPreload";
import { areImportedOriginalsHeld } from "sharedHelpers/importedOriginals";
import { log } from "sharedHelpers/logger";
import {
  canPreloadPickerPhoto,
  preloadPickerPhoto,
} from "sharedHelpers/pickerCropPreload";
import { getRemovedGroupPhotoUris } from "sharedHelpers/removedGroupPhotoUris";
import {
  devicePhotoKey, isStagedPhotoScheduledForDeletion, listStagedPhotoNodes,
} from "sharedHelpers/usbStaging";

type PhotoNode = PhotoIdentifier["node"];

const logger = log.extend( "preloadNewestPickerPhotos" );

// How many of the newest library photos to look through for ones not yet
// imported, as the picker's first page does.
const LIBRARY_PAGE = 60;

// The device URI a picker photo is recorded under once imported, which is what
// the picker hides it by.
export const getDeviceUriFromNode = ( node: PhotoNode ): string | null => {
  // A staged SD card photo (see usbStaging.ts), not a library asset
  if ( Platform.OS === "ios" && !node.image.uri.startsWith( "file://" ) ) {
    if ( !node.id ) {
      return null;
    }
    return normalizeDevicePhotoUri( `ph://${node.id}` );
  }
  return normalizeDevicePhotoUri( node.image.uri );
};

// Whether the picker hides a photo staged off a USB drive: it's scheduled for
// deletion, on a saved observation, or being imported now. One that is only
// recorded as imported is shown, since an import cut short leaves photos like
// that, and they would be kept in the app out of sight. Null for any other
// device photo. Both sets hold devicePhotoKeys.
export const isStagedPhotoHidden = (
  uri: string,
  onObservations: Set<string>,
  recordedAsImported: Set<string>,
): boolean | null => {
  const scheduled = isStagedPhotoScheduledForDeletion( uri );
  if ( scheduled !== false ) return scheduled;
  const key = devicePhotoKey( uri );
  return onObservations.has( key )
    || ( recordedAsImported.has( key ) && areImportedOriginalsHeld( ) );
};

export const isPickerPreloadable = ( node: PhotoNode ) => !isVideoNode( node )
  && !( node.image.filename ?? "" ).toLowerCase( ).endsWith( ".gif" )
  && canPreloadPickerPhoto( node.image.uri );

// The photos the picker will open on: its newest, minus the ones it hides as
// already imported or scheduled for deletion.
const newestPickerPhotos = async ( realm: Realm ): Promise<PhotoNode[]> => {
  if ( Platform.OS !== "ios" || PRELOAD_LOOKAHEAD <= 0 || realm.isClosed ) return [];
  try {
    // Checked, never requested: this runs without the user asking for Photos.
    const status = await iosReadGalleryPermission( "readWrite" );
    const library = status === "granted" || status === "limited"
      ? ( await CameraRoll.getPhotos( {
        first: LIBRARY_PAGE,
        assetType: "Photos",
        include: ["filename"],
      } ) ).edges.map( edge => edge.node )
      : [];
    const staged = await listStagedPhotoNodes( );
    if ( realm.isClosed ) return [];
    const hidden = new Set( [
      ...getPreviouslyUploadedDevicePhotoUrisSet( realm ),
      ...getRemovedGroupPhotoUris( ),
    ].map( devicePhotoKey ) );
    const onObservations = new Set(
      getDevicePhotoUrisOnObservations( realm ).map( devicePhotoKey ),
    );
    const isHidden = ( node: PhotoNode ) => {
      const uri = getDeviceUriFromNode( node );
      if ( !uri ) return false;
      return isStagedPhotoHidden( uri, onObservations, hidden )
        ?? hidden.has( devicePhotoKey( uri ) );
    };
    return [...library, ...staged]
      .sort( ( a, b ) => b.timestamp - a.timestamp )
      .filter( node => isPickerPreloadable( node ) && !isHidden( node ) )
      .slice( 0, PRELOAD_LOOKAHEAD );
  } catch ( error ) {
    logger.error( "Could not preload the newest photos for the picker", error );
    return [];
  }
};

const prepare = ( nodes: PhotoNode[] ) => nodes
  .forEach( node => preloadPickerPhoto( node.image.uri, node.image.filename ) );

// Prepares the photos the picker will open on before it is opened, as a USB
// import lands photos in it. The picker keeps preparing whatever is on top once
// it is open; these are the same photos, so they are prepared once (see
// pickerCropPreload).
export async function preloadNewestPickerPhotos( realm: Realm ): Promise<void> {
  prepare( await newestPickerPhotos( realm ) );
}

// After a Group Photos import: deletes the crop sources, which have served
// their purpose, but for photos the picker will open on next, and prepares any
// of those that aren't yet. Deleting them all prepared 180 of 716 photos twice
// (Dec 26-28). isImporting: whether another import is under way, whose cropper
// may be drawing from them; then nothing is deleted.
export async function preparePickerAfterImport(
  realm: Realm,
  isImporting: ( ) => boolean,
): Promise<void> {
  const nodes = await newestPickerPhotos( realm );
  if ( !isImporting( ) ) {
    await clearCropSources( nodes.map( node => node.image.uri ) ).catch( error => {
      logger.error( "Could not delete crop sources after an import", error );
    } );
  }
  prepare( nodes );
}
