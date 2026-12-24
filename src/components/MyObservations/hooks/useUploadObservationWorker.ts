import { useQueryClient } from "@tanstack/react-query";
import {
  adjustIconicTaxaObservationCount,
} from "components/MyObservations/hooks/useIconicTaxaObservationCounts";
import { navigationRef } from "navigation/navigationUtils";
import { RealmContext } from "providers/contexts";
import {
  useCallback, useEffect, useRef,
} from "react";
import type { AppStateStatus } from "react-native";
import { AppState, Platform } from "react-native";
import { EventRegister } from "react-native-event-listeners";
import Observation from "realmModels/Observation";
import type { RealmObservation } from "realmModels/types";
import {
  beginBackgroundUploadTask,
  endBackgroundUploadTask,
} from "sharedHelpers/backgroundExecution";
import { iconicTaxaGroupForTaxonName } from "sharedHelpers/iconicTaxaGroupOrder";
import { log } from "sharedHelpers/logger";
import {
  useCurrentUser,
  useTranslation,
} from "sharedHooks";
import {
  MAX_CONCURRENT_UPLOADS,
  UPLOAD_CANCELLED,
  UPLOAD_COMPLETE,
  UPLOAD_IN_PROGRESS,
} from "stores/createUploadObservationsSlice";
import useStore from "stores/useStore";
import uploadObservation from "uploaders/observationUploader";
import { logUploadsFinished, recordObservationUploaded } from "uploaders/uploadAnalytics";
import beginContinuedUpload from "uploaders/utils/continuedUpload";
import handleUploadError, { RECOVERY_BY } from "uploaders/utils/errorHandling";
import { persistObservationUploadError } from "uploaders/utils/persistUploadError";
import {
  INCREMENT_SINGLE_UPLOAD_PROGRESS,
} from "uploaders/utils/progressTracker";
import createUploadAbortController from "uploaders/utils/uploadAbort";

import { MS_BEFORE_TOOLBAR_RESET, MS_BEFORE_UPLOAD_TIMES_OUT } from "./useUploadObservations";

const logger = log.extend( "useUploadObservationWorker" );

// UUIDs whose upload promise hasn't settled yet, when each started, and the
// signal that ends it.
//
// The effect below already means to skip observations that are in flight, but
// it reads activeUploads, and both resetUploadObservationsSlice and
// stopAllUploads empty that map wholesale while the promises it was tracking
// are still running. Nothing then remembers those uploads exist, so the next
// session starts them again on top of themselves — two attempts mutating one
// observation's photos ("Accessing object which has been invalidated").
//
// A module-level map survives those resets, which is the whole point. Aborted
// entries older than the upload timeout are treated as gone rather than blocking
// the observation forever, in case a promise never settles at all. Age alone
// doesn't mean that: the timeout leaves out time the app spent suspended.
const inFlightUploads = new Map<string, { startedAt: number; signal: AbortSignal }>( );

const { useRealm } = RealmContext;

const useUploadObservationWorker = ( ) => {
  const realm = useRealm( );
  const queryClient = useQueryClient( );
  const currentUser = useCurrentUser( );
  const backgroundTaskActiveRef = useRef<boolean>( false );

  const addFirstUploadUuid = useStore( state => state.addFirstUploadUuid );

  const addUploadError = useStore( state => state.addUploadError );
  const completeUploads = useStore( state => state.completeUploads );
  const activeUploads = useStore( state => state.activeUploads );
  const removeDeletedObsFromUploadQueue = useStore(
    state => state.removeDeletedObsFromUploadQueue,
  );
  const finishUpload = useStore( state => state.finishUpload );
  const startActiveUpload = useStore( state => state.startActiveUpload );
  const resetUploadObservationsSlice = useStore( state => state.resetUploadObservationsSlice );
  const updateTotalUploadProgress = useStore( state => state.updateTotalUploadProgress );
  const uploadQueue = useStore( state => state.uploadQueue );
  const uploadStatus = useStore( state => state.uploadStatus );
  const resetSyncToolbar = useStore( state => state.resetSyncToolbar );
  const initialNumObservationsInQueue = useStore( state => state.initialNumObservationsInQueue );
  const stopAllUploads = useStore( state => state.stopAllUploads );
  const abortController = useStore( storeState => storeState.abortController );

  const { t } = useTranslation( );

  useEffect( () => {
    // eslint-disable-next-line no-undef
    let timer: number | NodeJS.Timeout;
    if ( [UPLOAD_COMPLETE, UPLOAD_CANCELLED].indexOf( uploadStatus ) >= 0 ) {
      timer = setTimeout( () => {
        resetUploadObservationsSlice( );
      }, MS_BEFORE_TOOLBAR_RESET );
    } else {
      timer = setTimeout( () => {
        resetSyncToolbar( );
      }, MS_BEFORE_TOOLBAR_RESET );
    }
    return () => {
      clearTimeout( timer );
    };
  }, [
    resetSyncToolbar,
    resetUploadObservationsSlice,
    uploadStatus,
  ] );

  useEffect( ( ) => {
    if ( uploadStatus === UPLOAD_COMPLETE || uploadStatus === UPLOAD_CANCELLED ) {
      logUploadsFinished( );
    }
  }, [uploadStatus] );

  useEffect( ( ) => {
    const progressListener = EventRegister.addEventListener(
      INCREMENT_SINGLE_UPLOAD_PROGRESS,
      increments => {
        const uuid = increments[0];
        const increment = increments[1];
        updateTotalUploadProgress( uuid, increment );
      },
    );
    return ( ) => {
      EventRegister?.removeEventListener( progressListener as string );
    };
  }, [
    updateTotalUploadProgress,
  ] );

  const endActiveBackgroundTask = useCallback( async ( ) => {
    if ( !backgroundTaskActiveRef.current ) {
      return;
    }

    await endBackgroundUploadTask( );
    backgroundTaskActiveRef.current = false;
  }, [] );

  const startBackgroundTaskIfNeeded = useCallback( async ( ) => {
    if ( backgroundTaskActiveRef.current ) {
      return;
    }

    backgroundTaskActiveRef.current = await beginBackgroundUploadTask( );
  }, [] );

  useEffect( ( ) => {
    const ensureBackgroundTask = async ( nextAppState: AppStateStatus ) => {
      const uploadsActive = uploadStatus === UPLOAD_IN_PROGRESS;

      if ( Platform.OS === "android" ) {
        if ( uploadsActive ) {
          await startBackgroundTaskIfNeeded( );
        } else {
          await endActiveBackgroundTask( );
        }
        return;
      }

      if (
        uploadsActive
        && ( nextAppState === "background" || nextAppState === "inactive" )
      ) {
        await startBackgroundTaskIfNeeded( );
        return;
      }

      if ( !uploadsActive || nextAppState === "active" ) {
        await endActiveBackgroundTask( );
      }
    };

    if ( uploadStatus === UPLOAD_IN_PROGRESS ) {
      ensureBackgroundTask( AppState.currentState );
    } else {
      endActiveBackgroundTask( );
    }

    const subscription = AppState.addEventListener( "change", ensureBackgroundTask );

    return ( ) => {
      subscription.remove( );
      endActiveBackgroundTask( );
    };
  }, [endActiveBackgroundTask, startBackgroundTaskIfNeeded, uploadStatus] );

  // Has to be asked for while the app is still in the foreground, so when
  // uploads start rather than when the app leaves the screen
  useEffect(
    ( ) => ( uploadStatus === UPLOAD_IN_PROGRESS
      ? beginContinuedUpload( )
      : undefined ),
    [uploadStatus],
  );

  const uploadObservationAndCatchError = useCallback( async ( observation: RealmObservation ) => {
    const { uuid } = observation;
    const startedAt = Date.now( );
    const previousAttempt = inFlightUploads.get( uuid );
    if ( previousAttempt ) {
      const msSinceFirstAttempt = startedAt - previousAttempt.startedAt;
      if (
        !previousAttempt.signal.aborted
        || msSinceFirstAttempt < MS_BEFORE_UPLOAD_TIMES_OUT
      ) {
        const state = useStore.getState( );
        logger.errorWithExtra( "upload_duplicate_attempt", {
          msSinceFirstAttempt,
          inFlight: inFlightUploads.size,
          activeUploads: Object.keys( state.activeUploads ).length,
          queueLength: state.uploadQueue.length,
          uploadStatus: state.uploadStatus,
        } );
        // The first attempt's finally still owns this UUID and will clear it
        // from activeUploads and the queue when it settles.
        return;
      }
    }
    // Recorded before uploading, since needs_sync clears as soon as the server creates the
    // record, while photos are still uploading. Edits to an uploaded observation aren't recorded.
    const isFirstUpload = !observation._synced_at;
    if ( isFirstUpload ) addFirstUploadUuid( uuid );
    const { signal, release } = createUploadAbortController(
      abortController?.signal,
      MS_BEFORE_UPLOAD_TIMES_OUT,
      ( ) => logger.infoWithExtra( "upload_timed_out", {
        ms: MS_BEFORE_UPLOAD_TIMES_OUT,
        inFlight: inFlightUploads.size,
      } ),
    );
    inFlightUploads.set( uuid, { startedAt, signal } );
    try {
      await uploadObservation( observation, realm, { signal } );
      recordObservationUploaded( realm, isFirstUpload );
    } catch ( uploadErr ) {
      const uploadError = uploadErr as Error;
      // A batch the user stopped is not a batch that failed, so don't leave
      // the toolbar reporting errors for uploads they cancelled themselves.
      if ( abortController?.signal.aborted ) {
        return;
      }
      if ( uploadError.name === "AbortError" ) {
        addUploadError( "aborted", observation.uuid );
      } else {
        let uploadFailureResult: {
          message: string;
          recoveryPossible: boolean;
          recoveryBy?: typeof RECOVERY_BY[keyof typeof RECOVERY_BY];
        };
        try {
          uploadFailureResult = handleUploadError( uploadError, t );
        } catch {
          uploadFailureResult = {
            message: uploadError.message,
            recoveryPossible: false,
          };
        }
        const { message, recoveryPossible, recoveryBy } = uploadFailureResult;
        persistObservationUploadError( realm, observation, message );

        if ( message?.match( /That observation no longer exists./ ) ) {
          removeDeletedObsFromUploadQueue( uuid );
          await Observation.deleteLocalObservation( realm, uuid );
        } else {
          addUploadError( message, uuid );
          if ( recoveryPossible && recoveryBy === RECOVERY_BY.LOGIN_AGAIN ) {
            stopAllUploads( );
            if ( navigationRef.isReady( ) ) {
              navigationRef.navigate( "LoginStackNavigator" );
            }
          }
        }
      }
    } finally {
      release( );
      // Re-read, since the upload can fail after creating the record, or delete it locally
      const uploaded = realm.objectForPrimaryKey<RealmObservation>( "Observation", uuid );
      if ( isFirstUpload && uploaded?._synced_at ) {
        adjustIconicTaxaObservationCount(
          queryClient,
          currentUser?.id,
          iconicTaxaGroupForTaxonName( uploaded.taxon?.iconic_taxon_name ),
          1,
        );
      }
      // Only if this attempt is still the one being tracked: a stale entry
      // above is overwritten rather than reused, and the abandoned attempt
      // settling later must not clear its replacement.
      if ( inFlightUploads.get( uuid )?.signal === signal ) inFlightUploads.delete( uuid );
      finishUpload( uuid );
      // Read fresh state after finishUpload updates the store, rather
      // than the stale closure values captured when this callback was created.
      const freshState = useStore.getState( );
      // stopAllUploads already put the session in its cancelled state; calling
      // completeUploads here would relabel a batch the user stopped as one
      // that finished.
      if ( !abortController?.signal.aborted
        && freshState.uploadQueue.length === 0
        && Object.keys( freshState.activeUploads ).length === 0 ) {
        completeUploads( );
      }
    }
  }, [
    abortController,
    addFirstUploadUuid,
    addUploadError,
    completeUploads,
    currentUser?.id,
    finishUpload,
    queryClient,
    realm,
    removeDeletedObsFromUploadQueue,
    stopAllUploads,
    t,
  ] );

  useEffect( ( ) => {
    if (
      uploadStatus !== UPLOAD_IN_PROGRESS
      || uploadQueue.length === 0
      || !abortController
      || abortController.signal.aborted
    ) {
      return;
    }

    const activeCount = Object.keys( activeUploads ).length;
    const slotsAvailable = MAX_CONCURRENT_UPLOADS - activeCount;
    if ( slotsAvailable <= 0 ) return;

    // Skip UUIDs already in-flight so we don't start the same observation twice
    const notYetActive = uploadQueue.filter( uuid => !activeUploads[uuid] );
    const uuidsToStart = notYetActive.slice( -Math.min( slotsAvailable, notYetActive.length ) );
    uuidsToStart.forEach( uuid => {
      const localObservation = realm.objectForPrimaryKey<RealmObservation>(
        "Observation",
        uuid,
      );
      if ( localObservation ) {
        startActiveUpload( uuid, localObservation );
        uploadObservationAndCatchError( localObservation );
      }
    } );
  }, [
    abortController,
    activeUploads,
    initialNumObservationsInQueue,
    realm,
    startActiveUpload,
    uploadObservationAndCatchError,
    uploadQueue,
    uploadStatus,
  ] );
};

export default useUploadObservationWorker;
