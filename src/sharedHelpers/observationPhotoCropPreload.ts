import Photo from "realmModels/Photo";
import type { RealmObservationPhoto, RealmObservationPhotoPojo } from "realmModels/types";
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";
import exportLibraryOriginalForCrop from "sharedHelpers/exportLibraryOriginalForCrop";
import type { PreloadResult } from "sharedHelpers/imageCropPreload";
import { enqueuePreload, preloadCache, releaseCropSource } from "sharedHelpers/imageCropPreload";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";

// An observation photo is prepared for cropping when it's opened from the
// observation edit screen, so that time spent looking at it comes off the wait
// in the crop editor (a median of 1.9 s, up to 18 s, Dec 28).
//
// The editor otherwise loads an observation's photo afresh each time, since a
// load kept from before may be of an older version of it. It uses one prepared
// here only if the photo still has the source and crop it was prepared from.

type ObservationPhoto = RealmObservationPhoto | RealmObservationPhotoPojo;

export interface ObservationPhotoCropSource {
  cropSourceUri: string;
  existingSavedCrop: NormalizedCrop | null;
  originalDevicePhotoUri?: string;
}

interface Preparation {
  key: string;
  discarded: boolean;
}

const preparations = new Map<string, Preparation>( );

const keyFor = ( source: ObservationPhotoCropSource ) => JSON.stringify( [
  source.cropSourceUri,
  source.existingSavedCrop,
  source.originalDevicePhotoUri ?? null,
] );

export const observationPhotoCropSource = (
  obsPhoto: ObservationPhoto,
  imageUri: string,
): ObservationPhotoCropSource => ( {
  cropSourceUri: Photo.displayCropEditorSourcePhoto( obsPhoto.photo ) || imageUri,
  existingSavedCrop: Photo.savedNormalizedCrop( obsPhoto.photo ),
  originalDevicePhotoUri: obsPhoto.originalDevicePhotoUri,
} );

export const loadObservationPhotoForCrop = (
  imageUri: string,
  { cropSourceUri, existingSavedCrop, originalDevicePhotoUri }: ObservationPhotoCropSource,
): Promise<PreloadResult | null> => enqueuePreload( imageUri, cropSourceUri, existingSavedCrop, {
  // The full-resolution original while the photo library still has it,
  // rather than the observation's own upload-sized copy. Not for a GIF: the
  // library may have the video it was made from.
  exportSource: originalDevicePhotoUri && !isAnimatedImageUri( cropSourceUri )
    ? async noteOrigin => await exportLibraryOriginalForCrop(
      originalDevicePhotoUri,
      existingSavedCrop && cropSourceUri,
      noteOrigin,
    ) ?? ensureLocalImageForCrop( cropSourceUri, "original", noteOrigin )
    : undefined,
} );

export const prepareObservationPhotoForCrop = ( obsPhoto: ObservationPhoto ) => {
  const imageUri = Photo.displayCropSourcePhoto( obsPhoto.photo );
  if ( !imageUri ) return;
  const source = observationPhotoCropSource( obsPhoto, imageUri );
  const key = keyFor( source );
  const earlier = preparations.get( imageUri );
  if ( earlier ) {
    // Closed and opened again before it finished loading. If the photo has
    // changed since, that load is of the old version, so leave it discarded and
    // let the editor do its own.
    if ( earlier.key === key ) earlier.discarded = false;
    return;
  }
  const preparation: Preparation = { key, discarded: false };
  preparations.set( imageUri, preparation );
  preloadCache.delete( imageUri );
  loadObservationPhotoForCrop( imageUri, source ).catch( ( ) => null ).then( result => {
    // Taken by the editor
    if ( preparations.get( imageUri ) !== preparation ) return;
    if ( result && !preparation.discarded ) return;
    preparations.delete( imageUri );
    if ( result ) releaseCropSource( imageUri, [result.localUri, result.displayUri] );
  } );
};

// Deletes the full-size files of photos that were opened but not cropped
export const discardPreparedObservationPhotos = ( exceptImageUri?: string ) => {
  [...preparations].forEach( ( [imageUri, preparation] ) => {
    if ( imageUri === exceptImageUri ) return;
    const finished = preloadCache.get( imageUri );
    if ( finished ) {
      preparations.delete( imageUri );
      releaseCropSource( imageUri, [finished.localUri, finished.displayUri] );
    } else {
      preparation.discarded = true;
    }
  } );
};

// For the editor as it opens: whether what's prepared (or still being prepared)
// for this photo is of the photo as it is now. The files are the editor's from
// here on.
export const takePreparedObservationPhoto = (
  imageUri: string,
  source: ObservationPhotoCropSource,
): boolean => {
  const preparation = preparations.get( imageUri );
  preparations.delete( imageUri );
  return preparation?.key === keyFor( source );
};
