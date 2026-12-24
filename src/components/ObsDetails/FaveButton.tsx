import {
  faveObservation,
  unfaveObservation,
} from "api/observations";
import type { ApiOpts } from "api/types";
import classNames from "classnames";
import {
  ActivityIndicator,
  INatIconButton,
} from "components/SharedComponents";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback, useMemo, useRef, useState,
} from "react";
import type { AccessibilityActionEvent } from "react-native";
import { Alert } from "react-native";
import type { RealmObservation } from "realmModels/types";
import type { UserPojo } from "realmModels/User";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import {
  useAuthenticatedMutation,
  useTranslation,
} from "sharedHooks";
import useStore from "stores/useStore";
import colors from "styles/tailwindColors";
import withRetry from "uploaders/utils/retry";

const { useRealm } = RealmContext;

const OBS_IMAGE_ACTION_ICON_SIZE = 50;

// The server can 404 an observation for a little while after creating it (the
// uploader retries its own fave for the same reason), so a fave tapped just as
// an upload finishes retries a 404 instead of showing an error.
const JUST_UPLOADED_MS = 2 * 60 * 1000;

interface FaveParams {
  uuid: string;
  justUploaded: boolean;
}

interface FaveError {
  json?: {
    error?: unknown;
    errors?: { message?: unknown }[];
  };
  message?: string;
  status?: number;
}

const callFaveApi = (
  apiFn: typeof faveObservation | typeof unfaveObservation,
  { uuid, justUploaded }: FaveParams,
  optsWithAuth: ApiOpts,
) => ( justUploaded
  ? withRetry( ( ) => apiFn( { uuid }, optsWithAuth ), { alsoRetryStatuses: [404] } )
  : apiFn( { uuid }, optsWithAuth ) );

// handleError JSON-parses API error messages, so a message can be a string, an
// array, or a nested object like { error: "..." } or { errors: { base: [...] } }.
// Collect the strings so the alert never shows "[object Object]".
const apiErrorText = ( value: unknown ): string => {
  if ( value === null || value === undefined ) return "";
  if ( typeof value === "string" ) return value;
  if ( typeof value === "number" || typeof value === "boolean" ) return String( value );
  const parts = Array.isArray( value )
    ? value.map( apiErrorText )
    : Object.values( value ).map( apiErrorText );
  return parts.filter( Boolean ).join( "; " );
};

interface Props {
  observation: {
    id?: number;
    uuid: string;
    // Realm schema has vote_scope "string?"; faves are votes without a scope
    votes?: {
      user_id: number;
      vote_scope?: string | null;
    }[];
    wasSynced?: ( ) => boolean;
  };
  currentUser?: UserPojo | null;
  afterToggleFave?: ( faved: boolean ) => void;
  stacked?: boolean;
}

const FaveButton = ( {
  observation,
  currentUser,
  afterToggleFave = ( ) => undefined,
  stacked = false,
}: Props ) => {
  const { t } = useTranslation( );
  const realm = useRealm( );
  const uuid = observation?.uuid;
  const [loading, setLoading] = useState( false );

  const isUnuploaded = useMemo( ( ) => {
    if ( !observation ) return false;
    // Real Realm observations expose wasSynced( ). Observations mapped for the
    // MyObservations screen are plain objects without that method, so fall back
    // to checking for a server-assigned id, which is only set once uploaded.
    return typeof observation.wasSynced === "function"
      ? !observation.wasSynced( )
      : !observation.id;
  }, [observation] );

  const observationFaved = useMemo( ( ) => {
    if ( !observation ) return null;
    const faves = observation.votes?.filter( vote => vote?.vote_scope === null ) || [];

    if ( isUnuploaded ) {
      return faves.length > 0;
    }

    if ( currentUser && faves.length > 0 ) {
      const viewerFaved = faves.find( fave => fave.user_id === currentUser.id );
      return !!viewerFaved;
    }
    return null;
  }, [
    currentUser,
    observation,
    isUnuploaded,
  ] );

  const [isFaved, setIsFavedState] = useState( observationFaved || false );
  // A super-fave is kept on this device only and is always also a fave, so a
  // stored super-fave on an observation that was unfaved elsewhere is ignored.
  const storedSuperFave = useStore( state => !!uuid && !!state.superFaves[uuid] );
  const setSuperFave = useStore( state => state.setSuperFave );
  const clearSuperFave = useStore( state => state.clearSuperFave );
  const isSuperFaved = isFaved && storedSuperFave;
  // Taps that queue up while the JS thread is busy all run before the button
  // re-renders, so they would all see the same `isFaved` and the spinner
  // wouldn't be up yet to block them. Each one then sent its own fave, and the
  // server, which doesn't dedupe concurrent faves, stored every one. These refs
  // update synchronously, so a queued tap sees the state the one before it set.
  const isFavedRef = useRef( isFaved );
  const requestInFlightRef = useRef( false );
  const setIsFaved = useCallback( ( faved: boolean ) => {
    isFavedRef.current = faved;
    setIsFavedState( faved );
  }, [] );

  const showErrorAlert = ( error: FaveError ) => {
    let msg = apiErrorText( error?.json?.errors?.map( err => err?.message ) )
      || apiErrorText( error?.json?.error );
    if ( error?.status === 401 ) {
      msg = t( "You-need-log-in-to-do-that" );
    } else if ( error?.status === 429 ) {
      msg = t( "Connection-problem-Please-try-again-later" );
    } else if ( !msg ) {
      msg = error?.message?.match( /Network request failed/ )
        ? t( "Connection-problem-Please-try-again-later" )
        : t( "Something-went-wrong" );
    }
    Alert.alert(
      t( "Error-title" ),
      msg,
      [{ text: t( "OK" ) }],
      { cancelable: true },
    );
  };

  // Mirrors the fave state onto the local Realm record. This has to happen for
  // uploaded observations too, not just unuploaded ones: nothing else refreshes
  // votes when faving from a list (e.g. the MyObservations grid), so without it
  // Realm keeps a stale fave and features that read it — the imported album — never
  // see the change.
  const writeLocalFave = useCallback( ( faved: boolean ) => {
    if ( realm.isClosed || !uuid ) return;
    // observation may be a plain object mapped for display (e.g. on the
    // MyObservations screen), so look up the Realm-managed record by uuid
    // rather than writing directly to the prop we were passed.
    const realmObservation = realm.objectForPrimaryKey<RealmObservation>( "Observation", uuid );
    if ( !realmObservation || !realmObservation.isValid( ) ) return;
    const userId = currentUser?.id || 0;
    safeRealmWrite( realm, ( ) => {
      const otherVotes = ( realmObservation.votes || [] )
        // Drop this user's fave; other users' faves and scoped votes stay put.
        // user_id 0 is the placeholder used when faving while logged out.
        .filter( v => !(
          v?.vote_scope === null && ( v?.user_id === userId || v?.user_id === 0 )
        ) )
        .map( v => ( {
          id: v.id,
          created_at: v.created_at,
          user_id: v.user_id,
          vote_flag: v.vote_flag,
          vote_scope: v.vote_scope,
        } ) );
      realmObservation.votes = faved
        ? [...otherVotes, {
          id: Math.floor( Math.random( ) * 1e9 ),
          user_id: userId,
          vote_flag: true,
          vote_scope: null,
        }]
        : otherVotes;
    }, "toggling favorite locally" );
  }, [realm, uuid, currentUser] );

  const { mutate: createUnfaveMutate } = useAuthenticatedMutation(
    ( params: FaveParams, optsWithAuth ) => callFaveApi( unfaveObservation, params, optsWithAuth ),
    {
      onSuccess: ( ) => {
        requestInFlightRef.current = false;
        afterToggleFave( false );
        setLoading( false );
      },
      onError: error => {
        requestInFlightRef.current = false;
        showErrorAlert( error );
        setIsFaved( true );
        writeLocalFave( true );
        setLoading( false );
      },
    },
  );

  const { mutate: createFaveMutate } = useAuthenticatedMutation(
    ( params: FaveParams, optsWithAuth ) => callFaveApi( faveObservation, params, optsWithAuth ),
    {
      onSuccess: ( ) => {
        requestInFlightRef.current = false;
        afterToggleFave( true );
        setLoading( false );
      },
      onError: error => {
        requestInFlightRef.current = false;
        showErrorAlert( error );
        // Can't be a super-fave without being a fave
        clearSuperFave( uuid );
        setIsFaved( false );
        writeLocalFave( false );
        setLoading( false );
      },
    },
  );

  const toggleFave = useCallback( ( ) => {
    if ( requestInFlightRef.current ) return;
    const newIsFaved = !isFavedRef.current;
    // Unfaving drops a super-fave too, e.g. a stale one from before the
    // observation was unfaved on another device
    if ( !newIsFaved ) clearSuperFave( uuid );
    // Decide from Realm at tap time, not from the prop: an upload can finish
    // while this screen is open without the prop changing identity, and a
    // fave stored locally after the uploader's last look at it never reaches
    // the server. While the upload is in flight, the local fave is what the
    // uploader sends once the observation exists on the server.
    const realmObservation = uuid && !realm.isClosed
      ? realm.objectForPrimaryKey<RealmObservation>( "Observation", uuid )
      : null;
    const unuploadedNow = realmObservation && realmObservation.isValid( )
      ? !realmObservation.wasSynced( )
      : isUnuploaded;
    if ( unuploadedNow ) {
      setLoading( true );
      writeLocalFave( newIsFaved );
      setIsFaved( newIsFaved );
      setLoading( false );
      afterToggleFave( newIsFaved );
      return;
    }
    if ( !currentUser ) return;
    requestInFlightRef.current = true;
    setLoading( true );
    setIsFaved( newIsFaved );
    // Optimistic: the server is the source of truth, but Realm has to reflect
    // the change now so a later refetch isn't the only thing that can. Reverted
    // in the mutation's onError below.
    writeLocalFave( newIsFaved );
    const syncedAt = realmObservation && realmObservation.isValid( )
      ? realmObservation._synced_at
      : null;
    const justUploaded = !!syncedAt && Date.now( ) - syncedAt.getTime( ) < JUST_UPLOADED_MS;
    if ( newIsFaved ) {
      createFaveMutate( { uuid, justUploaded } );
    } else {
      createUnfaveMutate( { uuid, justUploaded } );
    }
  }, [
    currentUser,
    createFaveMutate,
    createUnfaveMutate,
    setIsFaved,
    uuid,
    realm,
    isUnuploaded,
    writeLocalFave,
    afterToggleFave,
    clearSuperFave,
  ] );

  // Tapping a super-fave steps it down to a regular fave rather than
  // unfaving, so one stray tap can't lose the more selective rating
  const onPress = useCallback( ( ) => {
    if ( requestInFlightRef.current ) return;
    if ( isSuperFaved ) {
      clearSuperFave( uuid );
      return;
    }
    toggleFave( );
  }, [clearSuperFave, isSuperFaved, toggleFave, uuid] );

  // Long-pressing toggles the super-fave, faving the observation first if it
  // isn't already
  const toggleSuperFave = useCallback( ( ) => {
    if ( requestInFlightRef.current || !uuid ) return;
    if ( isSuperFaved ) {
      clearSuperFave( uuid );
      return;
    }
    setSuperFave( uuid, observation?.id );
    if ( !isFavedRef.current ) toggleFave( );
  }, [clearSuperFave, isSuperFaved, observation?.id, setSuperFave, toggleFave, uuid] );

  const onAccessibilityAction = useCallback( ( event: AccessibilityActionEvent ) => {
    if ( event.nativeEvent.actionName === "longpress" ) toggleSuperFave( );
  }, [toggleSuperFave] );

  if ( !observation ) {
    return null;
  }

  if ( !isUnuploaded && !currentUser ) {
    return null;
  }

  const positionClassName = stacked
    ? undefined
    : "absolute top-3 right-3";

  const iconSize = stacked
    ? OBS_IMAGE_ACTION_ICON_SIZE
    : 25;
  const buttonWidth = stacked
    ? OBS_IMAGE_ACTION_ICON_SIZE
    : undefined;
  const buttonHeight = stacked
    ? OBS_IMAGE_ACTION_ICON_SIZE
    : undefined;

  if ( loading ) {
    return (
      <ActivityIndicator
        className={classNames( positionClassName )}
        size={iconSize}
      />
    );
  }

  let accessibilityLabel = t( "Add-favorite" );
  if ( isSuperFaved ) {
    accessibilityLabel = t( "Remove-super-favorite" );
  } else if ( isFaved ) {
    accessibilityLabel = t( "Remove-favorite" );
  }

  return (
    <INatIconButton
      icon={isFaved
        ? "star"
        : "star-bold-outline"}
      size={iconSize}
      width={buttonWidth}
      height={buttonHeight}
      onPress={onPress}
      onLongPress={toggleSuperFave}
      accessibilityActions={[{
        name: "longpress",
        label: isSuperFaved
          ? t( "Remove-super-favorite" )
          : t( "Add-super-favorite" ),
      }]}
      onAccessibilityAction={onAccessibilityAction}
      color={isSuperFaved
        ? colors.yellow
        : colors.white}
      dropShadow
      className={classNames( positionClassName )}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={isSuperFaved
        ? t( "Makes-this-a-regular-favorite" )
        : undefined}
    />
  );
};

export default FaveButton;
