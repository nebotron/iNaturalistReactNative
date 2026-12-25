// @flow
import ObsMediaDisplay from "components/ObsDetailsSharedComponents/Media/ObsMediaDisplay";
import {
  isRenderablePhoto,
  isRenderableSound,
} from "components/ObsDetailsSharedComponents/Media/renderableMedia";
import compact from "lodash/compact";
import type { Node } from "react";
import React, { useMemo } from "react";
import Photo from "realmModels/Photo";
import { useCurrentUser } from "sharedHooks";
import useListItemObservation from "sharedHooks/useListItemObservation";

type Props = {
  observation: Object,
  tablet?: boolean
}

// TODO replace this hack. Without this you get errors about the
// photo objects being invalidated down in ObsMedia, but the
// questions remains, why are these objects getting invalidated in
// the first place? We are not deleting them, so what's happening
// to them and why?
function jsonifyPotentialRealmObjects( objects ) {
  return compact(
    Array.from( objects || [] ).map(
      object => (
        object.toJSON
          ? object.toJSON( )
          : object
      ),
    ),
  );
}

// Whether the stored copy of a photo is more recent than the one shown, which
// can be from the server or from before the user edited the photo
const isMoreRecent = ( stored, shown ) => {
  if ( Photo.hasLocalEdits( stored ) || Photo.isLaterUpload( stored, shown ) ) return true;
  if ( Photo.isLaterUpload( shown, stored ) ) return false;
  return !!stored?._synced_at && !!shown?._synced_at && stored._synced_at >= shown._synced_at;
};

const ObsMediaDisplayContainer = ( {
  observation,
  tablet = false,
}: Props ): Node => {
  const currentUser = useCurrentUser( );
  // Only auto-frame to the detected subject for other people's observations.
  // The user's own photos are cropped in the crop editor, not auto-detected
  // when simply viewing them.
  const belongsToCurrentUser = observation?.user?.login === currentUser?.login;
  // A new object after each change to the stored observation
  const storedObservation = useListItemObservation( belongsToCurrentUser
    ? observation?.uuid ?? null
    : null );
  const photos = useMemo( ( ) => jsonifyPotentialRealmObjects(
    (
      observation?.observationPhotos
      || observation?.observation_photos
      || []
    ).map( op => {
      const stored = storedObservation?.observationPhotos
        ?.find( storedOp => storedOp.uuid === op.uuid )?.photo;
      return isMoreRecent( stored, op.photo )
        ? stored
        : op.photo;
    } ),
  ).filter( isRenderablePhoto ), [observation, storedObservation] );
  const sounds = useMemo(
    ( ) => jsonifyPotentialRealmObjects(
      (
        observation?.observationSounds
        || observation?.observation_sounds
        || []
      ).map( os => os.sound ),
    ).filter( isRenderableSound ),
    [observation],
  );

  return (
    <ObsMediaDisplay
      autoDetectSubject={!belongsToCurrentUser}
      loading={!observation}
      latitude={observation?.latitude}
      longitude={observation?.longitude}
      photos={photos}
      sounds={sounds}
      tablet={tablet}
      timeObservedAt={observation?.time_observed_at}
    />
  );
};

export default ObsMediaDisplayContainer;
