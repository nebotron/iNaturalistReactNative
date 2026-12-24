import { NativeModules, Platform } from "react-native";
import exportLibraryOriginalForCrop from "sharedHelpers/exportLibraryOriginalForCrop";
import fileExists from "sharedHelpers/fileExists";
import { normalizeDevicePhotoUri } from "sharedHelpers/getOriginalDevicePhotoUri";
import { log } from "sharedHelpers/logger";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { enqueuePhotoLibraryWrite } from "sharedHelpers/promptDeleteOriginalDevicePhotos";
import { libraryUriFor } from "sharedHelpers/queuedDeletionAlbum";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import { refreshEditedAssetThumbnails } from "sharedHelpers/useDeviceImageThumbnail";
import { unlink } from "sharedHelpers/util";

const logger = log.extend( "editLibraryPhoto" );

const { ImageCropper } = NativeModules as {
  ImageCropper?: {
    editAsset?: (
      phUri: string,
      fileUri: string,
      crop: NormalizedCrop,
      brightness: number,
    ) => Promise<void>;
  };
};

interface LibraryPhotoEdit {
  // The device photo the observation photo was imported from
  deviceUri?: string | null;
  // The uncropped, unadjusted copy the app keeps
  originalUri?: string | null;
  // Whether to render from the library's own full-resolution original when it
  // can be had, rather than from originalUri
  preferLibraryOriginal: boolean;
  crop: NormalizedCrop;
  // Exposure gain, 1 = unchanged
  brightness: number;
}

// The last edit asked for of each asset, so one made while an earlier one is
// still waiting its turn replaces it
const latestEdits = new Map<string, LibraryPhotoEdit>( );

const applyEdit = async ( libraryUri: string, edit: LibraryPhotoEdit ) => {
  const isLatest = ( ) => latestEdits.get( libraryUri ) === edit;
  const exported = edit.preferLibraryOriginal
    ? await exportLibraryOriginalForCrop( libraryUri, edit.originalUri )
    : null;
  try {
    const source = exported ?? edit.originalUri;
    if ( !source || !( await fileExists( source ) ) ) {
      logger.warn( "No original to edit the Photos copy from" );
      return;
    }
    await enqueuePhotoLibraryWrite( async ( ) => {
      if ( !isLatest( ) ) return;
      await ImageCropper?.editAsset?.( libraryUri, source, edit.crop, edit.brightness );
      refreshEditedAssetThumbnails( libraryUri );
    } );
  } finally {
    if ( exported ) await unlink( stripFilePrefix( exported ) );
  }
};

// Applies the crop and brightness of an observation's photo to the photo in
// the Photos library it came from, as an edit that Revert in Photos undoes.
// Does nothing for a photo that isn't in Photos: one from a USB drive gets its
// edits when it's saved there. Never rejects; the observation has the edit
// either way. iOS only.
const editLibraryPhoto = async ( edit: LibraryPhotoEdit ): Promise<void> => {
  const deviceUri = normalizeDevicePhotoUri( edit.deviceUri );
  if ( Platform.OS !== "ios" || !ImageCropper?.editAsset || !deviceUri ) return;
  const libraryUri = libraryUriFor( deviceUri );
  if ( !libraryUri.startsWith( "ph://" ) ) return;
  latestEdits.set( libraryUri, edit );
  try {
    await applyEdit( libraryUri, edit );
  } catch ( error ) {
    const code = ( error as { code?: string } | undefined )?.code;
    if ( code === "EDIT_DECLINED" || code === "ASSET_NOT_FOUND" ) {
      logger.info( `Photos copy not edited: ${code}` );
    } else {
      logger.error( "Could not edit the Photos copy of an observation photo", error );
    }
  } finally {
    if ( latestEdits.get( libraryUri ) === edit ) latestEdits.delete( libraryUri );
  }
};

export default editLibraryPhoto;
