import { fetchUserMe } from "api/users";
import { RealmContext } from "providers/contexts";
import { useCallback, useEffect } from "react";
import { UpdateMode } from "realm";
import User from "realmModels/User";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import { setFirebaseDataCollectionEnabled } from "sharedHelpers/tracking";
import {
  useAuthenticatedQuery,
  useCurrentUser,
} from "sharedHooks";

const { useRealm } = RealmContext;

interface UseUserMeOptions {
  updateRealm?: boolean;
}

const useUserMe = ( options: UseUserMeOptions ) => {
  const realm = useRealm( );
  const currentUser = useCurrentUser( );
  const updateRealm = options?.updateRealm;
  const enabled = !!( currentUser );

  const {
    data: remoteUser,
    isLoading,
    refetch: refetchUserMe,
    dataUpdatedAt,
  } = useAuthenticatedQuery(
    ["fetchUserMe"],
    optsWithAuth => fetchUserMe( { }, optsWithAuth ),
    {
      enabled,
    },
  );

  const updateUser = useCallback( ( ) => {
    if ( remoteUser && updateRealm ) {
      safeRealmWrite( realm, ( ) => {
        realm.create( User, remoteUser, UpdateMode.Modified );
      }, "modifying current user via remote fetch in useUserMe" );
    }
    if ( remoteUser ) {
      setFirebaseDataCollectionEnabled( !remoteUser.prefers_no_tracking );
    }
  }, [
    realm,
    remoteUser,
    updateRealm,
  ] );

  // The Menu shows the saved count. Only these, whatever updateRealm says:
  // preferences changed offline may not have reached the server yet.
  useEffect( ( ) => {
    const savedUser = User.currentUser( realm );
    if ( !remoteUser || savedUser?.id !== remoteUser.id ) return;
    const counts = {
      identifications_count: remoteUser.identifications_count,
      observations_count: remoteUser.observations_count,
    };
    const isChanged = ( key: keyof typeof counts ) => typeof counts[key] === "number"
      && counts[key] !== savedUser[key];
    if ( !isChanged( "identifications_count" ) && !isChanged( "observations_count" ) ) return;
    safeRealmWrite( realm, ( ) => {
      if ( isChanged( "identifications_count" ) ) {
        savedUser.identifications_count = counts.identifications_count;
      }
      if ( isChanged( "observations_count" ) ) {
        savedUser.observations_count = counts.observations_count;
      }
    }, "saving current user's counts in useUserMe" );
  }, [realm, remoteUser] );

  useEffect( ( ) => {
    if ( dataUpdatedAt && updateUser ) {
      updateUser( );
    }
  }, [dataUpdatedAt, updateUser] );

  return {
    remoteUser,
    isLoading,
    refetchUserMe,
  };
};

export default useUserMe;
