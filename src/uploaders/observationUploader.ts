import { INatApiError } from "api/error";
import {
  createObservation,
  faveObservation,
  unfaveObservation,
  updateObservation,
} from "api/observations";
import { getJWT, isLoggedIn } from "components/LoginSignUp/AuthenticationService";
import { Alert, AppState } from "react-native";
import type Realm from "realm";
import type { RealmObservation, RealmObservationPojo } from "realmModels/types";
import { recordUploadedDevicePhotoUrisFromObservation } from
  "sharedHelpers/duplicateUploadedDevicePhotos";
import { log } from "sharedHelpers/logger";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import { awaitObservationSaveFinished } from "sharedHelpers/saveObservation";
import useStore from "stores/useStore";
import uploadAnnotations from "uploaders/annotationsUploader";
import prepareObservationForUpload from "uploaders/dataTransformation/prepareObservationForUpload";
import {
  attachMediaToObservation,
  createDeferredMarks,
  uploadObservationMedia,
} from "uploaders/mediaUploader";
import syncProjectChildDeletions from "uploaders/projectChildrenDeleter";
import { uploadProjectChildren } from "uploaders/projectChildrenUploader";
import {
  formatUploadErrorMessage,
  RecoverableError,
  RECOVERY_BY,
} from "uploaders/utils/errorHandling";
import {
  clearObservationUploadError,
} from "uploaders/utils/persistUploadError";
import { trackObservationUpload } from "uploaders/utils/progressTracker";
import markRecordUploaded from "uploaders/utils/realmSync";
import releaseUploadedPhotos from "uploaders/utils/releaseUploadedPhotos";
import withRetry from "uploaders/utils/retry";
import { attachUploadFailureDetails } from "uploaders/utils/uploadFailureDetails";
import {
  describeConnection, describeUploadStats, takeUploadStats,
} from "uploaders/utils/uploadStats";

const logger = log.extend( "observationUploader" );

// Past this an upload is slow enough to be worth a log line of its own.
const SLOW_UPLOAD_MS = 30000;

// Aborts are an expected outcome of stopAllUploads (the user cancelling, or
// the per-upload timeout in createUploadAbortController) rather than an
// unexpected failure, so they're worth a line but not at error level — their
// volume was crowding out the failures actually worth alerting on.
function logUploadFailure(
  message: string,
  error: Error,
  extra: Record<string, unknown>,
): void {
  const logFn = error?.name === "AbortError"
    ? logger.warnWithExtra
    : logger.errorWithExtra;
  logFn( message, error, extra );
}

interface UploadOptions {
  api_token?: string;
  signal: AbortSignal;
}

interface UploadParams {
  observation: Partial<RealmObservationPojo>;
  fields: {
    id: boolean;
  };
  id?: string; // for updating observation only
  ignore_photos?: boolean; // for updating observation only
}

interface ObservationApiResponse {
  page: number;
  per_page: number;
  total_results: number;
  results: {
    uuid: string;
    id: number;
  }[];
}

async function validateAndGetToken( ): Promise<string> {
  const apiToken = await getJWT( false, "upload" );
  if ( !apiToken ) {
    const error = new RecoverableError( "Gack, tried to upload an observation without API token!" );
    // getJWT returns null for two very different reasons: we're signed out, or
    // we're signed in and the refresh didn't come back (unreachable API, an
    // in-flight backoff, a stored token past the window we'll reuse it in).
    // Only the first is the user's to fix. Asking someone who still holds an
    // access token to re-enter their password every time a refresh misses is
    // how a working login turns into a daily login prompt.
    if ( !await isLoggedIn( ) ) {
      error.recoveryBy = RECOVERY_BY.LOGIN_AGAIN;
    }
    throw error;
  }
  return apiToken;
}

async function createOrUpdateObservation(
  observation: RealmObservation,
  newObs: Partial<RealmObservationPojo>,
  options: UploadOptions,
): Promise<ObservationApiResponse | null> {
  const wasPreviouslySynced = observation.wasSynced( );
  const uploadParams: UploadParams = {
    observation: { ...newObs },
    fields: { id: true },
  };

  if ( wasPreviouslySynced ) {
    return withRetry( () => updateObservation( {
      ...uploadParams,
      id: newObs.uuid,
      ignore_photos: true,
    }, options ) );
  }
  return withRetry( () => createObservation( uploadParams, options ) );
}

function createErrorContext( stage: string, startTime: number ) {
  const totalDuration = Date.now() - startTime;
  const appState = AppState.currentState;

  let errorContext = `stage: ${stage}`;
  if ( appState === "background" || appState === "inactive" ) {
    errorContext += `, app backgrounded (${appState})`;
  }

  return { errorContext, totalDuration };
}

// Several uploaded marks in one Realm commit, which costs far more than what's
// in it. If one fails the commit is undone, so each is then saved alone.
function saveUploadedMarks( realm: Realm, marks: ( ( ) => void )[] ) {
  if ( marks.length > 1 ) {
    try {
      safeRealmWrite( realm, ( ) => {
        marks.forEach( mark => mark( ) );
      }, "marking records uploaded together in observationUploader" );
      return;
    } catch ( error ) {
      logger.warn( "Marking records uploaded together failed, marking each alone", error );
    }
  }
  marks.forEach( mark => mark( ) );
}

async function uploadObservation(
  observation: RealmObservation,
  realm: Realm,
  opts: UploadOptions,
): Promise<ObservationApiResponse | null> {
  const uploadStartTime = Date.now( );
  const obsProgress = trackObservationUpload( observation.uuid );
  obsProgress.start( );

  // A save made moments ago may still be filling in the location
  await awaitObservationSaveFinished( observation.uuid );

  clearObservationUploadError( realm, observation );

  const newObs = prepareObservationForUpload( observation );

  // Step 1: upload the photos/sounds (before uploading the observation itself)
  let mediaItems;
  let mediaDuration = 0;
  try {
    const apiToken = await validateAndGetToken( );
    const mediaStartTime = Date.now( );
    mediaItems = await uploadObservationMedia(
      observation,
      { ...opts, api_token: apiToken },
      realm,
    );
    mediaDuration = Date.now( ) - mediaStartTime;
  } catch ( error ) {
    const {
      errorContext, totalDuration,
    } = createErrorContext( "media_upload", uploadStartTime );
    error.message = `Media upload failed: ${error.message}`;
    const errorWithDetails = attachUploadFailureDetails(
      error,
      "media_upload",
      uploadStartTime,
    );
    logUploadFailure(
      `Upload: Failed ${observation.uuid} after ${totalDuration}ms - ${errorContext}`
      + ": Media upload failed",
      error,
      errorWithDetails.uploadFailureDetails,
    );
    throw errorWithDetails;
  }

  // Step 2: upload or modify observation with revalidated token
  let response;
  let obsDuration = 0;
  try {
    const apiToken = await validateAndGetToken( );
    const obsStartTime = Date.now( );
    response = await createOrUpdateObservation(
      observation,
      newObs,
      { ...opts, api_token: apiToken },
    );
    obsDuration = Date.now( ) - obsStartTime;

    obsProgress.complete( );
    if ( !response ) {
      throw new Error( "No response from observation upload" );
    }
  } catch ( error ) {
    const {
      errorContext, totalDuration,
    } = createErrorContext( "observation_upload", uploadStartTime );
    error.message = `Observation upload failed: ${error.message}`;
    const errorWithDetails = attachUploadFailureDetails(
      error,
      "observation_upload",
      uploadStartTime,
    );
    logUploadFailure(
      `Upload: Failed ${observation.uuid} after ${totalDuration}ms - ${errorContext}`
      + ": Observation upload failed",
      error,
      errorWithDetails.uploadFailureDetails,
    );
    throw errorWithDetails;
  }

  // Server UUID
  const { uuid: obsUUID, id: obsId } = response.results[0];

  // A super-fave made before upload has no server id yet, and Explore's
  // super-fave filter searches by id
  if ( typeof obsId === "number" && useStore.getState( ).superFaves[observation.uuid] ) {
    useStore.getState( ).setSuperFave( observation.uuid, obsId );
  }

  // Step 3: attach media to observation with revalidated token
  let attachDuration = 0;
  const attachedMarks = createDeferredMarks( );
  // For a failure: what did get attached mustn't be sent again
  const saveAttachedMarks = ( ) => {
    try {
      saveUploadedMarks( realm, attachedMarks.take( ) );
    } catch ( markError ) {
      logger.error( `Couldn't mark media of ${observation.uuid} attached`, markError );
    }
  };
  try {
    const apiToken = await validateAndGetToken( );
    const attachStartTime = Date.now( );
    await attachMediaToObservation(
      obsUUID,
      mediaItems,
      { ...opts, api_token: apiToken },
      realm,
      attachedMarks,
    );
    attachDuration = Date.now( ) - attachStartTime;
    // Requests for these come before the observation's own mark, time enough
    // for the app to be killed with the marks unsaved
    if (
      observation.projectObservations?.length
      || observation.observationFieldValues?.length
      || observation.annotations?.length
    ) {
      saveUploadedMarks( realm, attachedMarks.take( ) );
    }
  } catch ( error ) {
    saveAttachedMarks( );
    const {
      errorContext, totalDuration,
    } = createErrorContext( "media_attachment", uploadStartTime );
    error.message = `Media attachment failed: ${error.message}`;
    const errorWithDetails = attachUploadFailureDetails(
      error,
      "media_attachment",
      uploadStartTime,
    );
    logUploadFailure(
      `Upload: Failed ${observation.uuid} after ${totalDuration}ms - ${errorContext}`
      + ": Media attachment failed",
      error,
      errorWithDetails.uploadFailureDetails,
    );
    throw errorWithDetails;
  }

  // Step 4: upload project field values, project observations and annotations
  let childrenDuration = 0;
  try {
    const apiToken = await validateAndGetToken( );
    const childrenStartTime = Date.now( );
    const childOptions = { ...opts, api_token: apiToken };
    await syncProjectChildDeletions( observation, childOptions, realm );
    if ( obsUUID ) {
      await uploadProjectChildren( obsUUID, observation, childOptions, realm );
      await uploadAnnotations( obsUUID, observation, childOptions, realm );
    }
    childrenDuration = Date.now( ) - childrenStartTime;
  } catch ( error ) {
    saveAttachedMarks( );
    const {
      errorContext, totalDuration,
    } = createErrorContext( "project_children_upload", uploadStartTime );
    logger.error(
      `Upload: Failed ${observation.uuid} after ${totalDuration}ms - ${errorContext}`
      + ": Project children upload failed",
      error,
    );
    if (
      error instanceof INatApiError
      && error.status === 422
    ) {
      const displayMessage = formatUploadErrorMessage( error );
      Alert.alert( "Error", displayMessage );
    }
    error.message = `Project children upload failed: ${error.message}`;
    throw error;
  }

  // Step 5: mark observation as uploaded in realm
  try {
    saveUploadedMarks( realm, [
      ...attachedMarks.take( ),
      ( ) => markRecordUploaded( observation.uuid, null, "Observation", response, realm ),
      ( ) => {
        const uploadedObservation = realm.objectForPrimaryKey<RealmObservation>(
          "Observation",
          observation.uuid,
        );
        if ( uploadedObservation ) {
          recordUploadedDevicePhotoUrisFromObservation( realm, uploadedObservation );
        }
      },
    ] );
  } catch ( error ) {
    const {
      errorContext, totalDuration,
    } = createErrorContext( "realm_update", uploadStartTime );
    const realmError = attachUploadFailureDetails(
      new Error( `Realm update failed: ${error.message}` ),
      "realm_update",
      uploadStartTime,
    );
    logger.errorWithExtra(
      `Upload: Failed ${observation.uuid} after ${totalDuration}ms - ${errorContext}`
      + ": Realm update failed",
      error,
      realmError.uploadFailureDetails,
    );
    throw realmError;
  }

  // Step 6: favorite observation if it was locally favorited. Read the
  // current record, since the user can fave or unfave while the upload is in
  // flight and that local change is what has to reach the server.
  const isLocallyFavorited = ( ) => {
    if ( realm.isClosed ) return false;
    const current = realm.objectForPrimaryKey<RealmObservation>(
      "Observation",
      observation.uuid,
    );
    if ( !current?.isValid( ) ) return false;
    return ( current.votes || [] ).some( v => v?.vote_scope === null );
  };

  if ( isLocallyFavorited( ) ) {
    try {
      const apiToken = await validateAndGetToken( );
      // The observation was created moments ago, so a 404 here means the
      // server hasn't caught up with it yet, not that it doesn't exist —
      // worth another try rather than silently dropping the user's fave.
      await withRetry( () => faveObservation(
        { uuid: obsUUID },
        { ...opts, api_token: apiToken },
      ), { alsoRetryStatuses: [404] } );
      // The observation is marked synced by now, so an unfave tapped while
      // the fave above was retrying went straight to the server and may have
      // landed before it. Undo the fave so the server matches what they see.
      if ( !isLocallyFavorited( ) ) {
        await unfaveObservation(
          { uuid: obsUUID },
          { ...opts, api_token: await validateAndGetToken( ) },
        );
      }
    } catch ( error ) {
      const { uploadFailureDetails } = attachUploadFailureDetails(
        error,
        "favorite",
        uploadStartTime,
      );
      logger.errorWithExtra(
        `Upload: Failed to favorite ${observation.uuid} after upload`,
        error,
        uploadFailureDetails,
      );
    }
  }

  await releaseUploadedPhotos( realm, observation.uuid );

  const totalDuration = Date.now( ) - uploadStartTime;
  const { unsyncedObservationPhotos, unsyncedObservationSounds } = mediaItems;
  const uploadedMediaCount = unsyncedObservationPhotos.length + unsyncedObservationSounds.length;
  const uploadStats = takeUploadStats( observation.uuid );
  // A successful upload takes ~7s (p50 over 636 logged uploads), and logging
  // every one of them was the single largest source of log volume. The tail is
  // what's worth reading — p99 was 94s and the slowest 173s — so only report
  // uploads slow enough that the user waited on them.
  if ( totalDuration > SLOW_UPLOAD_MS ) {
    const details = describeUploadStats( uploadStats, await describeConnection( ) );
    logger.info(
      `Upload: Slow completion ${observation.uuid} - total: ${totalDuration}ms`
        + `, media: ${mediaDuration}ms, obs: ${obsDuration}ms, attach: ${attachDuration}ms`
        + `, children: ${childrenDuration}ms`
        + `, uploaded items: ${uploadedMediaCount}${details}`,
    );
  }

  // note: removed observation fetch at the end of the upload, because we don't actually
  // need this operation here
  return response;
}

export default uploadObservation;
