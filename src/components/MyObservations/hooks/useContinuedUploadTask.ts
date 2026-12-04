import { useEffect, useRef } from "react";
import type { AppStateStatus } from "react-native";
import { AppState } from "react-native";
import {
  beginContinuedUploads,
  endContinuedUploads,
  updateContinuedUploads,
} from "sharedHelpers/continuedUploads";
import { log } from "sharedHelpers/logger";
import { useTranslation } from "sharedHooks";
import { UPLOAD_IN_PROGRESS } from "stores/createUploadObservationsSlice";
import useStore from "stores/useStore";

const logger = log.extend( "useContinuedUploadTask" );

// The system's progress bar counts in these, from the toolbar's 0-1 progress,
// which moves with each photo, sound and observation sent rather than only
// with each finished observation
const PROGRESS_UNITS = 1000;

type TaskState = "idle" | "requesting" | "held" | "ended";

type Translate = ReturnType<typeof useTranslation>["t"];

// "Uploading 2 of 5 observations", as the My Observations banner says it
const progressText = (
  t: Translate,
  numUploadsAttempted: number,
  initialNumObservationsInQueue: number,
) => t( "Uploading-x-of-y-observations", {
  total: initialNumObservationsInQueue,
  currentUploadCount: Math.min( numUploadsAttempted, initialNumObservationsInQueue ),
} );

// Holds a continued-processing task (continuedUploads.ts) while uploads run,
// so they carry on after the user leaves the app rather than freezing once
// the ~30 s background task runs out. The task can only be requested from
// the foreground, so a batch that starts in the background asks once the app
// is next in front.
const useContinuedUploadTask = ( ) => {
  const { t } = useTranslation( );
  const uploadStatus = useStore( state => state.uploadStatus );
  const toolbarProgress = useStore( state => state.totalToolbarProgress );
  const numUploadsAttempted = useStore( state => state.numUploadsAttempted );
  const initialNumObservationsInQueue = useStore( state => state.initialNumObservationsInQueue );
  const taskState = useRef<TaskState>( "idle" );

  const subtitle = progressText( t, numUploadsAttempted, initialNumObservationsInQueue );

  useEffect( ( ) => {
    const uploading = uploadStatus === UPLOAD_IN_PROGRESS;
    if ( !uploading ) {
      if ( taskState.current === "held" ) {
        endContinuedUploads( Object.keys( useStore.getState( ).errorsByUuid ).length === 0 );
      }
      taskState.current = "idle";
      return ( ) => {};
    }

    const request = async ( appState: AppStateStatus ) => {
      if ( appState !== "active" || taskState.current !== "idle" ) return;
      taskState.current = "requesting";
      const state = useStore.getState( );
      const granted = await beginContinuedUploads(
        t( "Upload-in-progress" ),
        progressText( t, state.numUploadsAttempted, state.initialNumObservationsInQueue ),
        PROGRESS_UNITS,
      );
      logger.info( `upload_continued_task granted=${granted}` );
      if ( !granted ) {
        // Asked again the next time the app comes to the front
        if ( taskState.current === "requesting" ) taskState.current = "idle";
        return;
      }
      if ( taskState.current !== "requesting"
        || useStore.getState( ).uploadStatus !== UPLOAD_IN_PROGRESS ) {
        // The batch ended while the request was out
        endContinuedUploads( true );
        return;
      }
      taskState.current = "held";
    };

    request( AppState.currentState );
    const subscription = AppState.addEventListener( "change", request );
    return ( ) => subscription.remove( );
  }, [t, uploadStatus] );

  useEffect( ( ) => {
    if ( taskState.current !== "held" ) return;
    const completed = Math.round( Math.min( 1, toolbarProgress ) * PROGRESS_UNITS );
    updateContinuedUploads( completed, PROGRESS_UNITS, subtitle ).then( expired => {
      if ( !expired || taskState.current !== "held" ) return;
      // Expired by the system, or cancelled from its progress UI. Uploads go
      // on under the shared background task; not asked for again this batch.
      taskState.current = "ended";
      endContinuedUploads( false );
      logger.info( "upload_continued_task_expired" );
    } );
  }, [subtitle, toolbarProgress] );
};

export default useContinuedUploadTask;
