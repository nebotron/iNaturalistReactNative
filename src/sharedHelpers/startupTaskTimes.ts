import performance from "react-native-performance";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "startupTaskTimes" );

// How long each deferred startup task (useDeferredStartup) holds the JS thread,
// logged once per launch. Content is up about 0.3 s after launch but the screen
// takes a median of 2.2 s to respond (startup_tti, Dec 20-26), without anything
// saying what runs in between. Compare each task's `at` with
// screenInteractiveMs: both count from nativeLaunchStart.
//
// blockedMs is the time until the task first waits for something, not the work
// it does after that.
const SLOWEST_LOGGED = 10;

interface TaskTime {
  name: string;
  at: number;
  blockedMs: number;
}

let taskTimes: TaskTime[] = [];
let logged = false;

export const timeStartupTask = <T>( name: string, run: ( ) => T ): T => {
  const start = performance.now( );
  try {
    return run( );
  } finally {
    if ( !logged ) {
      taskTimes.push( {
        name,
        at: start,
        blockedMs: Math.round( performance.now( ) - start ),
      } );
    }
  }
};

export const logStartupTaskTimes = ( ) => {
  if ( logged || taskTimes.length === 0 ) return;
  logged = true;
  // performance.now( ) counts from the phone's boot, as the native marks do
  const launchedAt = performance.getEntriesByName( "nativeLaunchStart" )[0]?.startTime;
  logger.infoWithExtra( "perf_startup", {
    tasks: taskTimes.length,
    blockedMs: taskTimes.reduce( ( sum, { blockedMs } ) => sum + blockedMs, 0 ),
    slowest: taskTimes
      .filter( ( { blockedMs } ) => blockedMs > 0 )
      .sort( ( a, b ) => b.blockedMs - a.blockedMs )
      .slice( 0, SLOWEST_LOGGED )
      .map( task => ( {
        ...task,
        at: launchedAt === undefined
          ? "NA"
          : Math.round( task.at - launchedAt ),
      } ) ),
  } );
  taskTimes = [];
};
