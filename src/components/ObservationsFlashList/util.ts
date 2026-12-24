// Helpers for working with Realm or API records
import type { ApiObservationPhoto, ApiObservationSound } from "api/types";
import Sound from "realmModels/Sound";
import type { RealmPhoto, RealmSound } from "realmModels/types";

// Fields read below. Callers pass Realm observations, API observations (Explore)
// and the mapped objects from Observation.mapObservationForMyObs*Mode.
export interface ObservationMedia {
  observationPhotos?: { photo?: RealmPhoto | null }[];
  observation_photos?: ApiObservationPhoto[];
  observationSounds?: { sound?: RealmSound | null }[];
  observation_sounds?: ApiObservationSound[];
}

export function photoFromObservation( observation?: ObservationMedia ) {
  return observation?.observationPhotos?.[0]?.photo
    || observation?.observation_photos?.[0]?.photo
    || null;
}

export function photoCountFromObservation( observation: ObservationMedia ) {
  return observation?.observationPhotos?.length
    || observation?.observation_photos?.length
    || 0;
}

export function photosFromObservation( observation?: ObservationMedia ) {
  const photos = observation?.observationPhotos?.map( op => op.photo )
    ?? observation?.observation_photos?.map( op => op.photo )
    ?? [];
  return photos.filter( photo => !!photo );
}

export function observationHasSound( observation: ObservationMedia ) {
  return !!(
    observation?.observationSounds?.length
    || observation?.observation_sounds?.length
  );
}

// Playable URI of the observation's first sound, local file if there is one
export function soundUriFromObservation( observation?: ObservationMedia ) {
  const sound = observation?.observationSounds?.[0]?.sound
    || observation?.observation_sounds?.[0]?.sound;
  const url = sound?.file_url;
  return url
    ? Sound.getLocalSoundUri( url ) || url
    : undefined;
}
