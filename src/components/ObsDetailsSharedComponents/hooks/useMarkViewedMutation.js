// @flow
import { useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useState,
} from "react";
import Observation from "realmModels/Observation";
import markUpdatesViewedOnce from "sharedHelpers/markUpdatesViewedOnce";
import {
  useAuthenticatedMutation,
  useCurrentUser,
} from "sharedHooks";
import { fetchObservationUpdatesKey } from "sharedHooks/useObservationsUpdates";
import {
  markObservationNotificationsViewedLocally,
  mayHaveUnviewedUpdates,
} from "sharedHooks/useUnviewedNotificationsCount";
import useStore from "stores/useStore";

const useMarkViewedMutation = (
  localObservation: Object,
  markViewedLocally: ( ) => void,
  remoteObservation: Object,
) => {
  const currentUser = useCurrentUser( );
  const setObservationMarkedAsViewedAt = useStore(
    state => state.setObservationMarkedAsViewedAt,
  );
  const queryClient = useQueryClient( );
  const [isMarkingViewed, setIsMarkingViewed] = useState( false );

  const observation = localObservation || Observation.mapApiToRealm( remoteObservation );
  const uuid = observation?.uuid;

  const { mutate: markViewedMutate } = useAuthenticatedMutation(
    ( viewedParams, optsWithAuth ) => markUpdatesViewedOnce( viewedParams, optsWithAuth ),
    {
      onSuccess: sentHere => {
        // Most observations viewed have nothing unread, and then the lists
        // and counts can't have changed
        const hadUnviewed = localObservation?.comments_viewed === false
          || localObservation?.identifications_viewed === false
          || mayHaveUnviewedUpdates( uuid, currentUser?.id );
        if ( localObservation ) {
          markViewedLocally( );
        }
        if ( !hadUnviewed ) return;
        // Refetches the updates once, for useObsDetailsSharedLogic to act on
        queryClient.invalidateQueries( { queryKey: [fetchObservationUpdatesKey] } );
        // The lists only need this observation's updates marked viewed, which
        // is done here. Refetching one asks again for every page loaded and
        // the observations on it, and it does that anyway when next shown.
        markObservationNotificationsViewedLocally( queryClient, uuid );
        queryClient.invalidateQueries( {
          queryKey: ["useInfiniteNotificationsScroll"],
          refetchType: "none",
        } );
        // Set this value so NotificationsIconContainer knows to update the
        // notifications count, which a tapped notification already did
        if ( sentHere ) setObservationMarkedAsViewedAt( new Date( ) );
      },
    },
  );

  useEffect( ( ) => {
    // If user is not signed in, we can't mark as viewed
    if ( !currentUser ) return;
    if ( !uuid ) return;
    // If we're already in the process of marking as viewed, we don't want to
    // do it again
    if ( isMarkingViewed ) return;
    // If a local copy exists and it's already been marked as viewed, we're
    // probably good. Might be redundant with the prior check, though.
    if ( localObservation && localObservation.viewed( ) ) return;

    setIsMarkingViewed( true );
    markViewedMutate( { id: uuid } );
  }, [
    currentUser,
    localObservation,
    uuid,
    markViewedMutate,
    isMarkingViewed,
  ] );
};

export default useMarkViewedMutation;
