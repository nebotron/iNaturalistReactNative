import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { createUrlKeyedFirebaseLog } from "sharedHelpers/urlKeyedFirebaseLog";

interface LoggedCrop extends NormalizedCrop {
  // Made in the crop editor, for computer vision or against a photo's uncropped
  // original, so it isn't how the photo should be shown in a grid
  notForGrid?: boolean;
}

interface CropLogEntry {
  url: string;
  x: number;
  y: number;
  w: number;
  h: number;
  savedAt: number;
}

// Only remote photo URLs are worth syncing: local `file://`/`ph://` paths are
// ephemeral (they point at one device's temporary upload dir, so the offline
// training scripts can never fetch them) and, being long, their encoded keys
// overflow Firebase's 768-byte key limit and fail the PUT with HTTP 400.
const animalCropLog = createUrlKeyedFirebaseLog<LoggedCrop>( {
  storageKey: "animalCropLog",
  firebasePath: "crop_log",
  // The same photo is framed under whichever size variant the screen happens to
  // display (the crop editor saves the original URL, Suggestions looks the
  // medium one up), and the crop is normalized so it means the same thing at
  // every size. Key on the large URL both ways so a framing saved on one screen
  // is found on the next.
  normalizeKeyOnSave: true,
  shouldSync: url => url.startsWith( "http" ),
  toFirebaseEntry: ( url, crop ) => ( {
    url, x: crop.x, y: crop.y, w: crop.w, h: crop.h,
  } ),
} );

// Viewers show the local log, which contains everything this device labeled.
export const getAnimalCropLogAsArray = ( ): CropLogEntry[] => animalCropLog.list( )
  .filter( ( { url } ) => url.startsWith( "http" ) )
  .map( ( { url, value: crop, savedAt } ) => ( {
    url, x: crop.x, y: crop.y, w: crop.w, h: crop.h, savedAt,
  } ) )
  .reverse( );

export const saveAnimalCrop = (
  photoUrl: string,
  {
    x, y, w, h,
  }: NormalizedCrop,
  { notForGrid = false }: { notForGrid?: boolean } = {},
) => {
  animalCropLog.save( photoUrl, {
    x, y, w, h, ...( notForGrid && { notForGrid } ),
  } );
};

export const deleteAnimalCrop = ( photoUrl: string ) => animalCropLog.remove( photoUrl );

export const countUnsentAnimalCrops = ( ) => animalCropLog.countUnsent( );

export const maintainAnimalCropLog = ( ) => animalCropLog.maintain( );

export const getAnimalCrop = ( url: string ): LoggedCrop | null => animalCropLog.get( url );

// Notified whenever any crop is saved or removed, so screens showing a framed
// photo can pick up a framing the user just made somewhere else (e.g. saving
// in the crop editor opened from the Add an ID screen).
export const subscribeAnimalCropLog = (
  listener: ( ) => void,
): ( ) => void => animalCropLog.subscribe( listener );
