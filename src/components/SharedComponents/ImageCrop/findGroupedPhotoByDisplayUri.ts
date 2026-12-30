import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";

interface GroupedPhotoItem {
  originalDevicePhotoUri?: string | null;
  image: {
    uri: string;
    cropOriginalUri?: string;
    crop?: NormalizedCrop;
    // Seconds, when taken
    timestamp?: number | string;
  };
}

interface GroupedPhotoGroup {
  photos?: GroupedPhotoItem[];
}

export function findGroupedPhotoByDisplayUri(
  groupedPhotos: GroupedPhotoGroup[],
  displayUri: string,
): GroupedPhotoItem | null {
  for ( const group of groupedPhotos ) {
    const match = group.photos?.find( photo => photo.image.uri === displayUri );
    if ( match ) {
      return match;
    }
  }
  return null;
}

export default findGroupedPhotoByDisplayUri;
