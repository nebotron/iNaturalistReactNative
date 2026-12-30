import { exists } from "@dr.pogodin/react-native-fs";
import { photoLibraryPhotosPath, photoUploadPath, usbStagingPath } from "appConstants/paths";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import * as uuid from "uuid";

// An imported photo's original is kept once: where the import put it
// (galleryPhotos), or, for a photo off a USB drive, where it was staged
// (usbStaging). A crop refers to that file rather than keeping a copy, so
// whatever deletes from those folders asks what is still in use (importedOriginals.ts).

const FOLDERS: Record<string, string> = {
  photoUploads: photoUploadPath,
  galleryPhotos: photoLibraryPhotosPath,
  usbStaging: usbStagingPath,
};
const IN_FOLDER = /(?:^|\/)(photoUploads|galleryPhotos|usbStaging)\/([^/]+)$/;

// "<folder>/<name>" for a file in one of the folders above, under any app
// container (which moves with every app update), or null
export const relativeOriginalPath = ( pathOrUri: string ): string | null => {
  const match = IN_FOLDER.exec( pathOrUri );
  return match && `${match[1]}/${match[2]}`;
};

// Its path under the current app container, or null
export const currentOriginalPath = ( pathOrUri: string ): string | null => {
  const match = IN_FOLDER.exec( pathOrUri );
  return match && `${FOLDERS[match[1]]}/${match[2]}`;
};

export const isStagedOriginal = ( pathOrUri: string ) => (
  stripFilePrefix( pathOrUri ).startsWith( `${usbStagingPath}/` )
);

// Whether the file is an import's original, which is never copied, edited or
// deleted on behalf of one photo
export const isImportedOriginal = ( pathOrUri: string ) => (
  isStagedOriginal( pathOrUri )
  || stripFilePrefix( pathOrUri ).startsWith( `${photoLibraryPhotosPath}/` )
);

// Where to import a file to. Two photos can have the same name, and the one
// already there may be the original of an observation not uploaded yet.
export const newGalleryPhotoPath = async ( fileName: string ): Promise<string> => {
  const path = `${photoLibraryPhotosPath}/${fileName}`;
  return await exists( path )
    ? `${photoLibraryPhotosPath}/${uuid.v4( )}-${fileName}`
    : path;
};
