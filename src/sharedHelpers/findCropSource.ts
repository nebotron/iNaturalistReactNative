import Photo from "realmModels/Photo";
import type { RealmPhoto } from "realmModels/types";
import { cropOriginalUriFromPath, savedNormalizedCrop } from "sharedHelpers/cropPhotoMetadata";
import fileExists from "sharedHelpers/fileExists";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";

export interface CropSource {
  uri: string;
  // The edit still to be applied over uri; absent when it is already baked in
  crop?: NormalizedCrop;
  brightness?: number;
}

// The best version of a photo that can still be read, and the crop to apply
// over it. Synced observations have their photoUploads files swept
// (clearSyncedMediaForUpload) while Realm keeps the paths, so a local file is
// only used if it's still there: handing the cropper a deleted crop original
// failed every save of a cropped, uploaded photo to Photos ("Could not render
// cropped image", 2,071 times in a day), and left the crop editor with nothing
// to open for one (crop_source_prepare_failed, Dec 22).
const findCropSource = async ( photo: RealmPhoto ): Promise<CropSource | null> => {
  // The uncropped, unadjusted original with the crop and brightness over it,
  // as the device had it plus the edit.
  const original = cropOriginalUriFromPath( photo.cropOriginalLocalFilePath );
  if ( original && await fileExists( original ) ) {
    return {
      uri: original,
      crop: savedNormalizedCrop( photo ) ?? undefined,
      brightness: photo.cropBrightness ?? 1,
    };
  }
  // Else the observation's photo as it is: already cropped and brightened,
  // locally or as uploaded.
  const local = Photo.getLocalPhotoUri( photo.localFilePath );
  if ( local && await fileExists( local ) ) return { uri: local };
  const remote = Photo.displayOriginalPhoto( photo.url );
  return remote
    ? { uri: remote }
    : null;
};

export default findCropSource;
