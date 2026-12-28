import { AppState } from "react-native";
import { log } from "sharedHelpers/logger";
import { hermesStats } from "sharedHelpers/memoryWatermark";

const logger = log.extend( "gcStats" );

// What garbage collection costs, as one perf_gc line at most every
// SUMMARY_INTERVAL_MS. It was 51% of JS samples Dec 22-24, but samples can't
// say how long the pauses are or how much was allocated to cause them, which
// decides between allocating less and giving Hermes a larger heap.
const SUMMARY_INTERVAL_MS = 10 * 60 * 1000;

interface GcTotals {
  at: number;
  gcs: number;
  pauseSec: number;
  cpuSec: number;
  allocatedBytes: number;
}

let previous: GcTotals | null = null;

export const logGcStats = ( now = Date.now( ) ) => {
  const stats = hermesStats( );
  if ( !stats ) return;
  // All since launch
  const totals: GcTotals = {
    at: now,
    gcs: stats.js_numGCs ?? 0,
    // How long collections held up JS
    pauseSec: stats.js_gcTime ?? 0,
    // Also counts the old generation's background thread
    cpuSec: stats.js_gcCPUTime ?? 0,
    allocatedBytes: stats.js_totalAllocatedBytes ?? 0,
  };
  const since = previous;
  previous = totals;
  if ( !since || totals.gcs === since.gcs ) return;
  const gcs = totals.gcs - since.gcs;
  const pauseMs = ( totals.pauseSec - since.pauseSec ) * 1000;
  const toMB = ( bytes: number ) => Math.round( bytes / 1048576 );
  logger.infoWithExtra( "perf_gc", {
    windowSec: Math.round( ( now - since.at ) / 1000 ),
    gcs,
    pauseMs: Math.round( pauseMs ),
    meanPauseMs: Math.round( ( pauseMs / gcs ) * 10 ) / 10,
    cpuMs: Math.round( ( totals.cpuSec - since.cpuSec ) * 1000 ),
    allocatedMB: toMB( totals.allocatedBytes - since.allocatedBytes ),
    heapMB: toMB( stats.js_heapSize ?? 0 ),
    liveMB: toMB( stats.js_allocatedBytes ?? 0 ),
  } );
};

export const startGcStats = ( ) => {
  if ( !hermesStats( ) ) return;
  logGcStats( );
  setInterval( ( ) => logGcStats( ), SUMMARY_INTERVAL_MS );
  // Backgrounding may be the last chance before the process is killed, and
  // ending a window at each change keeps time in the background out of the
  // ones in front
  AppState.addEventListener( "change", state => {
    if ( state === "background" || state === "active" ) logGcStats( );
  } );
};
