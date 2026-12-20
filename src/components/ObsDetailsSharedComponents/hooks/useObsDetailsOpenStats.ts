import { useEffect, useRef } from "react";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "ObsDetails" );

// Opens quicker than this aren't logged, the same bar as slow_screen_transition
const SLOW_OPEN_MS = 800;

type Source = "local" | "remote" | "preloaded";

interface OpenStats {
  // When the screen first committed; every time below counts from it
  shownAt: number;
  commits: number;
  source: Source | null;
  firstContentMs: number | null;
  remoteMs: number | null;
  logged: boolean;
}

interface Args {
  hasLocalObservation: boolean;
  hasRemoteObservation: boolean;
  hasPreloadedObservation: boolean;
  fetchRemoteObservationEnabled: boolean;
  fetchRemoteObservationFailed: boolean;
}

// One perf_obsdetails line per slow open of ObsDetails: what the screen first
// drew from, when the server's copy arrived, and how many commits it took to
// go idle. Opening from Notifications took a median of 1.8 s (p90 12 s, Dec
// 13-20), but the JS profiles of those opens were too thin to say whether the
// wait was the network or rendering.
const useObsDetailsOpenStats = ( {
  hasLocalObservation,
  hasRemoteObservation,
  hasPreloadedObservation,
  fetchRemoteObservationEnabled,
  fetchRemoteObservationFailed,
}: Args ) => {
  const stats = useRef<OpenStats>( {
    shownAt: 0,
    commits: 0,
    source: null,
    firstContentMs: null,
    remoteMs: null,
    logged: false,
  } );

  const source: Source | null = ( hasLocalObservation && "local" )
    || ( hasRemoteObservation && "remote" )
    || ( hasPreloadedObservation && "preloaded" )
    || null;
  const remoteSettled = hasRemoteObservation || fetchRemoteObservationFailed;

  // Every commit
  useEffect( ( ) => {
    const { current } = stats;
    if ( current.commits === 0 ) current.shownAt = Date.now( );
    current.commits += 1;
  } );

  useEffect( ( ) => {
    const { current } = stats;
    if ( source && current.firstContentMs === null ) {
      current.source = source;
      current.firstContentMs = Date.now( ) - current.shownAt;
    }
    if ( remoteSettled && current.remoteMs === null ) {
      current.remoteMs = Date.now( ) - current.shownAt;
    }
  }, [source, remoteSettled] );

  // Once nothing more is coming (the server's copy has arrived, or none was
  // asked for), the next idle moment is when the screen is done
  const done = !fetchRemoteObservationEnabled || remoteSettled;
  useEffect( ( ) => {
    if ( !done || stats.current.logged ) return ( ) => undefined;
    const idleCallbackId = requestIdleCallback( ( ) => {
      const { current } = stats;
      if ( current.logged ) return;
      current.logged = true;
      const idleMs = Date.now( ) - current.shownAt;
      if ( idleMs < SLOW_OPEN_MS ) return;
      logger.infoWithExtra( "perf_obsdetails", {
        source: current.source ?? "none",
        firstContentMs: current.firstContentMs,
        remoteMs: current.remoteMs,
        remoteFetched: fetchRemoteObservationEnabled,
        remoteFailed: fetchRemoteObservationFailed,
        idleMs,
        commitsUntilIdle: current.commits,
      } );
    } );
    return ( ) => cancelIdleCallback( idleCallbackId );
  }, [done, fetchRemoteObservationEnabled, fetchRemoteObservationFailed] );
};

export default useObsDetailsOpenStats;
