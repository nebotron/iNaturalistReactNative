import type { SharedStackParamList } from "navigation/types";
import type { GroupCropResume, GroupedPhoto } from "stores/createObservationFlowSlice";

// Whether the cropper has, or will soon have, anything to show for a grid cell.
// All but a video still being made into a GIF, which its placeholder says
// (PhotoLibrary's placeholderGroup): that can take minutes, so nothing waits
// on it. The GIF is croppable once it lands.
export const isCroppable = ( photo: { croppable?: boolean; pending?: boolean } ): boolean => (
  !photo.pending || photo.croppable !== false
);

// The params that reopen the cropper where it was left, and the landed photos
// it still has to show, or null when there is nothing left of it to resume.
export const groupCropResumeParams = (
  resume: GroupCropResume | null,
  groupedPhotos: GroupedPhoto[],
): { params: SharedStackParamList["ImageCropEditor"]; remainingUris: string[] } | null => {
  if ( !resume ) return null;
  const photos = groupedPhotos.flatMap( group => group.photos ?? [] );
  if ( resume.cropImport ) {
    // A crop still being written when the cropper was left lands under a new
    // uri it never marked visited, but with its crop saved on it.
    const skip = new Set( resume.skipUris );
    const left = photos.filter( photo => isCroppable( photo )
      && !photo.image.crop
      && ( photo.image.uri === resume.imageUri || !skip.has( photo.image.uri ) ) );
    if ( !left.length ) return null;
    const remainingUris = left.filter( photo => !photo.pending ).map( photo => photo.image.uri );
    // The photo it was left on may since have been cropped or removed from the
    // grid, and reopening on it then draws a file that is no longer there.
    const imageUri = left.some( photo => photo.image.uri === resume.imageUri )
      ? resume.imageUri
      : remainingUris[0] ?? left[0].image.uri;
    return {
      params: {
        context: "groupPhotos",
        cropImport: true,
        imageUri,
        skipUris: [
          ...resume.skipUris,
          ...photos.filter( photo => photo.image.crop ).map( photo => photo.image.uri ),
        ],
      },
      remainingUris,
    };
  }
  const landed = new Set( photos
    .filter( photo => !photo.pending )
    .map( photo => photo.image.uri ) );
  const [imageUri, ...pendingImageUris] = [
    ...( resume.imageUri
      ? [resume.imageUri]
      : [] ),
    ...resume.pendingImageUris,
  ].filter( uri => landed.has( uri ) );
  if ( !imageUri ) return null;
  return {
    params: {
      context: "groupPhotos",
      imageUri,
      pendingImageUris,
    },
    remainingUris: [imageUri, ...pendingImageUris],
  };
};

// The My Observations tab with the cropper reopened on top of Group Photos
export const observationsTabWithCropper = (
  cropParams: SharedStackParamList["ImageCropEditor"],
  groupPhotosParams?: object,
) => ( {
  name: "ObservationsTab",
  state: {
    index: 2,
    routes: [
      { name: "ObsList" },
      { name: "GroupPhotos", params: groupPhotosParams },
      { name: "ImageCropEditor", params: cropParams },
    ],
  },
} );
