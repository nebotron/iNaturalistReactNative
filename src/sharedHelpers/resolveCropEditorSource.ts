import Photo from "realmModels/Photo";
import type { RealmPhoto } from "realmModels/types";
import { cropOriginalUriFromPath } from "sharedHelpers/cropPhotoMetadata";
import fileExists from "sharedHelpers/fileExists";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";

const WHOLE_FRAME: NormalizedCrop = {
  x: 0, y: 0, w: 1, h: 1,
};

// What the crop editor opens for an observation photo, and the crop already
// made of that file. Synced photos have their photoUploads files swept
// (clearSyncedMediaForUpload) while Realm keeps the paths, so local files are
// only used if they're still there. A saved crop is relative to the crop
// original: without it, all that's left is the already cropped photo, which is
// shown whole.
const resolveCropEditorSource = async (
  photo: RealmPhoto,
): Promise<{ uri: string; crop: NormalizedCrop | null } | null> => {
  const original = cropOriginalUriFromPath( photo.cropOriginalLocalFilePath );
  const savedCrop = Photo.savedNormalizedCrop( photo );
  if ( original && await fileExists( original ) ) return { uri: original, crop: savedCrop };
  const local = Photo.getLocalPhotoUri( photo.localFilePath );
  const uri = local && await fileExists( local )
    ? local
    : Photo.displayOriginalPhoto( photo.url );
  if ( !uri ) return null;
  return {
    uri,
    crop: original
      ? WHOLE_FRAME
      : savedCrop,
  };
};

export default resolveCropEditorSource;
