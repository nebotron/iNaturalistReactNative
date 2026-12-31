import { NativeModules, Platform } from "react-native";
import { MMKV } from "react-native-mmkv";
import { cropOriginalPathFromUri, cropOriginalUriFromPath } from "sharedHelpers/cropPhotoMetadata";
import exportLibraryOriginalForCrop from "sharedHelpers/exportLibraryOriginalForCrop";
import fileExists from "sharedHelpers/fileExists";
import { normalizeDevicePhotoUri } from "sharedHelpers/getOriginalDevicePhotoUri";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import { log } from "sharedHelpers/logger";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { enqueuePhotoLibraryWrite } from "sharedHelpers/promptDeleteOriginalDevicePhotos";
import { libraryUriFor, onStagedPhotosSaved } from "sharedHelpers/queuedDeletionAlbum";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import { devicePhotoKey, isUnsavedStagedPhoto } from "sharedHelpers/usbStaging";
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

// Edits Photos hasn't taken yet, by devicePhotoKey, so one cut short by the app
// being closed, or refused by Photos, is tried again on the next launch
// or return to the app.
const store = new MMKV( { id: "pending-library-edits" } );
const MAX_TRIES = 3;

interface PendingEdit {
  edit: LibraryPhotoEdit;
  // Counted before each try, so an edit that crashes the app can't do so on
  // every launch
  tries: number;
}

const readPending = ( key: string ): PendingEdit | null => {
  const raw = store.getString( key );
  if ( !raw ) return null;
  const pending = JSON.parse( raw ) as PendingEdit;
  // Stored relative: an app update moves the container
  return {
    ...pending,
    edit: { ...pending.edit, originalUri: cropOriginalUriFromPath( pending.edit.originalUri ) },
  };
};

const writePending = ( key: string, { edit, tries }: PendingEdit ) => {
  store.set( key, JSON.stringify( {
    edit: { ...edit, originalUri: cropOriginalPathFromUri( edit.originalUri ) },
    tries,
  } ) );
};

// The last edit asked for of each photo, by devicePhotoKey, so one made while
// an earlier one is still waiting its turn replaces it
const latestEdits = new Map<string, LibraryPhotoEdit>( );

// Edits of staged USB photos that aren't in Photos yet. Faving saves them there
// with the edits they have when the save starts, which this may be too late for.
const stagedEdits = new Map<string, LibraryPhotoEdit>( );

const applyEdit = async ( key: string, libraryUri: string, edit: LibraryPhotoEdit ) => {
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
      if ( latestEdits.get( key ) !== edit ) return;
      await ImageCropper?.editAsset?.( libraryUri, source, edit.crop, edit.brightness );
      refreshEditedAssetThumbnails( libraryUri );
      logger.info( `Edited the Photos copy, brightness ${edit.brightness.toFixed( 2 )}` );
    } );
  } finally {
    if ( exported ) await unlink( stripFilePrefix( exported ) );
  }
};

const tryEdit = async ( key: string, edit: LibraryPhotoEdit, tries: number ) => {
  const deviceUri = normalizeDevicePhotoUri( edit.deviceUri );
  const libraryUri = deviceUri && libraryUriFor( deviceUri );
  if ( !libraryUri?.startsWith( "ph://" ) ) {
    store.delete( key );
    return;
  }
  latestEdits.set( key, edit );
  writePending( key, { edit, tries: tries + 1 } );
  let triesUsed: number | null = null;
  try {
    await applyEdit( key, libraryUri, edit );
  } catch ( error ) {
    const code = ( error as { code?: string } | undefined )?.code;
    if ( code === "EDIT_DECLINED" || code === "ASSET_NOT_FOUND" ) {
      logger.info( `Photos copy not edited: ${code}` );
    } else {
      logger.error( "Could not edit the Photos copy of an observation photo", error );
      triesUsed = tries + 1;
    }
  }
  // A newer edit has its own record under the same key
  if ( latestEdits.get( key ) !== edit ) return;
  latestEdits.delete( key );
  if ( triesUsed !== null && triesUsed < MAX_TRIES ) {
    writePending( key, { edit, tries: triesUsed } );
  } else {
    store.delete( key );
  }
};

// Tries again the edits Photos hasn't taken, but for those still under way.
export const retryLibraryPhotoEdits = async ( ): Promise<void> => {
  if ( Platform.OS !== "ios" || !ImageCropper?.editAsset ) return;
  await Promise.all( store.getAllKeys( ).map( async key => {
    if ( latestEdits.has( key ) ) return;
    const pending = readPending( key );
    if ( !pending || pending.tries >= MAX_TRIES ) {
      store.delete( key );
      return;
    }
    await tryEdit( key, pending.edit, pending.tries );
  } ) );
};

// Applies the crop and brightness of an observation's photo to the photo in
// the Photos library it came from, as an edit that Revert in Photos undoes.
// A photo from a USB drive that isn't in Photos yet gets its edits when it's
// saved there. A GIF is left alone there: Photos would get one still frame, or
// have it over the video the GIF was made from. Never rejects; the observation
// has the edit either way. iOS only.
const editLibraryPhoto = async ( edit: LibraryPhotoEdit ): Promise<void> => {
  if ( Platform.OS !== "ios" || !ImageCropper?.editAsset ) return;
  if ( isAnimatedImageUri( edit.originalUri ) ) return;
  const deviceUri = normalizeDevicePhotoUri( edit.deviceUri );
  if ( !deviceUri ) {
    logger.info( "Photos copy not edited: the observation photo has no link to one" );
    return;
  }
  const key = devicePhotoKey( deviceUri );
  if ( isUnsavedStagedPhoto( deviceUri ) ) {
    stagedEdits.set( key, edit );
    return;
  }
  await tryEdit( key, edit, 0 );
};

const sameEdit = ( edit: LibraryPhotoEdit, crop?: NormalizedCrop, brightness?: number ) => (
  edit.brightness === brightness
  && !!crop
  && edit.crop.x === crop.x
  && edit.crop.y === crop.y
  && edit.crop.w === crop.w
  && edit.crop.h === crop.h
);

onStagedPhotosSaved( photos => photos.forEach( ( { uri, crop, brightness } ) => {
  const key = devicePhotoKey( uri );
  const edit = stagedEdits.get( key );
  stagedEdits.delete( key );
  if ( edit && !sameEdit( edit, crop, brightness ) ) void editLibraryPhoto( edit );
} ) );

export default editLibraryPhoto;
