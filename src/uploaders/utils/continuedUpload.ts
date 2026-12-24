import { t } from "i18next";
import { AppState, DeviceEventEmitter } from "react-native";
import {
  beginContinuedTask,
  endContinuedTask,
  updateContinuedTask,
} from "sharedHelpers/continuedTask";
import { log } from "sharedHelpers/logger";
import useStore from "stores/useStore";

const logger = log.extend( "continuedUpload" );

const UPDATE_INTERVAL_MS = 1000;
// Progress is reported in thousandths of the toolbar's increments
const UNITS_PER_INCREMENT = 1000;
// Sending a photo or sound counts for half an increment (see progressTracker)
const INCREMENTS_PER_FILE = 0.5;
// Requests smaller than this are API calls or logs, not photos or sounds
const MIN_FILE_BYTES = 20_000;

// Keeps uploads going after the app leaves the screen, which would otherwise
// stop about 30 seconds later. Call from the foreground when uploads start;
// call what it returns when they stop.
//
// iOS ends the task if its progress stalls, and the toolbar's progress only
// moves when a whole file is done, which can take minutes on a slow connection.
// So the bytes sent of files still on their way are counted in too.
const beginContinuedUpload = ( ): ( ) => void => {
  const sentFractions = new Map<number, number>( );
  let completed = 0;
  let holding = false;
  let stopped = false;
  let accepted = 0;
  let expired = 0;

  const getProgress = ( ) => {
    const state = useStore.getState( );
    const increments = Math.max( state.totalToolbarIncrements, 1 );
    const sending = Array.from( sentFractions.values( ) )
      .reduce( ( sum, fraction ) => sum + fraction * INCREMENTS_PER_FILE, 0 );
    const total = increments * UNITS_PER_INCREMENT;
    // Never backwards: a file stops counting here just before or after the
    // toolbar counts it, and a retry sends it again from the start
    completed = Math.max( completed, Math.min(
      total,
      Math.round( ( state.totalToolbarProgress * increments + sending ) * UNITS_PER_INCREMENT ),
    ) );
    const observations = state.initialNumObservationsInQueue;
    const settled = state.numUploadsAttempted - Object.keys( state.activeUploads ).length;
    return {
      total,
      subtitle: t( "Uploading-x-of-y", {
        currentUploadCount: Math.min( settled + 1, observations ),
        total: observations,
      } ),
    };
  };

  const begin = async ( ) => {
    holding = true;
    const { total, subtitle } = getProgress( );
    holding = await beginContinuedTask( "upload", t( "Upload-in-progress" ), subtitle, total );
    if ( holding ) accepted += 1;
  };

  const report = async ( ) => {
    if ( !holding ) return;
    const { total, subtitle } = getProgress( );
    const ended = await updateContinuedTask( "upload", completed, total, subtitle );
    if ( !ended || !holding || stopped ) return;
    // Uploads carry on until iOS suspends the app, then when it's next opened
    holding = false;
    expired += 1;
    endContinuedTask( "upload", false );
  };

  const listeners = [
    DeviceEventEmitter.addListener(
      "didSendNetworkData",
      ( [requestId, sent, total]: [number, number, number] ) => {
        if ( total >= MIN_FILE_BYTES ) sentFractions.set( requestId, sent / total );
      },
    ),
    DeviceEventEmitter.addListener(
      "didCompleteNetworkResponse",
      ( [requestId]: [number] ) => { sentFractions.delete( requestId ); },
    ),
    // Uploads that outlasted a task, or were refused one, can ask again
    AppState.addEventListener( "change", nextAppState => {
      if ( nextAppState === "active" && !holding ) begin( );
    } ),
  ];
  const interval = setInterval( report, UPDATE_INTERVAL_MS );
  begin( );

  return ( ) => {
    stopped = true;
    clearInterval( interval );
    listeners.forEach( listener => listener.remove( ) );
    endContinuedTask( "upload", true );
    logger.infoWithExtra( "continued_upload", { accepted, expired } );
  };
};

export default beginContinuedUpload;
