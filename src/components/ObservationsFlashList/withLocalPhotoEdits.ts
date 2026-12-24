import type { ApiObservation } from "api/types";
import Photo from "realmModels/Photo";
import type { RealmObservation } from "realmModels/types";

// API results keep the photo as it was when they were fetched, so an
// observation edited since (e.g. re-cropped) shows its old photo in Explore.
// Swaps in this device's copy of each photo that is newer: edited and not yet
// uploaded, or uploaded since, which gives the photo a new, higher id.
const withLocalPhotoEdits = (
  apiObservation: ApiObservation,
  localObservation: RealmObservation | null,
): ApiObservation => {
  let changed = false;
  const observationPhotos = apiObservation.observation_photos?.map( apiObsPhoto => {
    const local = localObservation?.observationPhotos
      ?.find( obsPhoto => obsPhoto.uuid === apiObsPhoto.uuid )?.photo;
    if ( !local ) return apiObsPhoto;
    const isNewer = Photo.hasLocalEdits( local )
      || ( local.id ?? 0 ) > ( apiObsPhoto.photo?.id ?? Infinity );
    if ( !isNewer ) return apiObsPhoto;
    changed = true;
    return {
      ...apiObsPhoto,
      // Copied, since a Realm object changes underneath a memoized tile
      photo: {
        id: local.id,
        url: local.url,
        localFilePath: local.localFilePath,
        _synced_at: local._synced_at,
        _updated_at: local._updated_at,
      },
    };
  } );
  return changed
    ? { ...apiObservation, observation_photos: observationPhotos }
    : apiObservation;
};

export default withLocalPhotoEdits;
