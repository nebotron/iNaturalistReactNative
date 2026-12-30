import { t } from "i18next";
import { NativeModules, Platform } from "react-native";
import {
  holdForBackgroundWork,
  isLocationHistoryTrackingEnabled,
  releaseBackgroundWork,
} from "sharedHelpers/locationHistoryTracker";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "continuedTask" );

// Keeps the app running in the background until work the user started is done,
// with its progress in the Dynamic Island, on the Lock Screen and in the
// notification list. There are two ways:
//
// - While location history is on, location updates keep the app running
//   (holdForWork in LocationRelaunch.h) and the app shows the progress itself
//   (ProgressActivity.swift).
// - Otherwise, iOS 26's continued-processing task (ContinuedTask.h). iOS draws
//   the progress for that one, including a banner that apps can't turn off,
//   which is why it's the second choice.

// Matches the identifiers in Info.plist's BGTaskSchedulerPermittedIdentifiers
type ContinuedTaskName = "usbimport" | "upload";

interface ContinuedTaskModule {
  begin: (
    name: ContinuedTaskName,
    title: string,
    subtitle: string,
    total: number,
  ) => Promise<boolean>;
  update: (
    name: ContinuedTaskName,
    completed: number,
    total: number,
    subtitle: string,
  ) => Promise<boolean>;
  end: ( name: ContinuedTaskName, success: boolean ) => void;
  showActivity: (
    name: ContinuedTaskName,
    title: string,
    subtitle: string,
    pausedText: string,
    fraction: number,
  ) => void;
  endActivity: ( name: ContinuedTaskName ) => void;
}

const nativeModule = Platform.OS === "ios"
  ? ( NativeModules as { ContinuedTask?: ContinuedTaskModule } ).ContinuedTask
  : undefined;

// Work kept running by location updates, or waiting to hear whether it can be
const locationRuns = new Map<ContinuedTaskName, { title: string }>( );

const showProgress = (
  name: ContinuedTaskName,
  title: string,
  subtitle: string,
  completed: number,
  total: number,
) => nativeModule?.showActivity(
  name,
  title,
  subtitle,
  t( "Paused-open-the-app-to-continue" ),
  completed / Math.max( total, 1 ),
);

const endLocationRun = ( name: ContinuedTaskName ) => {
  if ( !locationRuns.delete( name ) ) return;
  releaseBackgroundWork( name );
  nativeModule?.endActivity( name );
};

const beginSystemTask = async (
  name: ContinuedTaskName,
  title: string,
  subtitle: string,
  total: number,
): Promise<boolean> => (
  await nativeModule?.begin( name, title, subtitle, total ).catch( ( ) => false )
) ?? false;

// Resolves false where neither way is available, leaving the work on the shared
// background task alone. Must be called while the app is foregrounded.
export const beginContinuedTask = async (
  name: ContinuedTaskName,
  title: string,
  subtitle: string,
  total: number,
): Promise<boolean> => {
  if ( !nativeModule ) return false;
  const run = { title };
  locationRuns.set( name, run );
  const held = await holdForBackgroundWork( name );
  // Ended while waiting, which also released the hold
  if ( locationRuns.get( name ) !== run ) return false;
  if ( held ) {
    showProgress( name, title, subtitle, 0, total );
  } else {
    locationRuns.delete( name );
  }
  const accepted = held || await beginSystemTask( name, title, subtitle, total );
  logger.infoWithExtra( "continued_task", { name, location: held, accepted } );
  return accepted;
};

// Resolves true once the system or the user has ended the task
export const updateContinuedTask = async (
  name: ContinuedTaskName,
  completed: number,
  total: number,
  subtitle: string,
): Promise<boolean> => {
  const run = locationRuns.get( name );
  if ( !run ) {
    return ( await nativeModule?.update( name, completed, total, subtitle )
      .catch( ( ) => false ) ) ?? false;
  }
  if ( !isLocationHistoryTrackingEnabled( ) ) {
    // Just turned off in the app, so it's in the foreground and can still ask
    // iOS for a task. If refused, the work carries on without one.
    endLocationRun( name );
    await beginSystemTask( name, run.title, subtitle, total );
    return false;
  }
  showProgress( name, run.title, subtitle, completed, total );
  return false;
};

export const endContinuedTask = ( name: ContinuedTaskName, success: boolean ) => {
  endLocationRun( name );
  nativeModule?.end( name, success );
};
