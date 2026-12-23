import Photo from "realmModels/Photo";
import type { RealmPhoto } from "realmModels/types";
import fileExists from "sharedHelpers/fileExists";

// The best image still available to crop an observation photo from. Once an
// observation has synced, its files in photoUploads are swept at startup
// (clearSyncedMediaForUpload) while Realm keeps their paths, so a path being
// set doesn't mean there is a file: fall back from the uncropped original to
// the photo as it is now, then to the uploaded copy.
const findCropEditorSource = async ( photo: RealmPhoto ): Promise<string | null> => {
  const localUris = [
    Photo.displayCropEditorSourcePhoto( photo ),
    Photo.getLocalPhotoUri( photo.localFilePath ),
  ].filter( ( uri ): uri is string => !!uri?.startsWith( "file://" ) );
  // eslint-disable-next-line no-restricted-syntax
  for ( const uri of localUris ) {
    // eslint-disable-next-line no-await-in-loop
    if ( await fileExists( uri ) ) return uri;
  }
  return Photo.displayOriginalPhoto( photo.url ) ?? null;
};

export default findCropEditorSource;
