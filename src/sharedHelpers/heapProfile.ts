import { AppState } from "react-native";
import { MMKV } from "react-native-mmkv";
import { log } from "sharedHelpers/logger";
import {
  jsHeap,
  memoryProfileContext,
  setMemoryHighWaterListener,
} from "sharedHelpers/memoryWatermark";
import { getTunable } from "sharedHelpers/tunableParams";

const logger = log.extend( "heapProfile" );

// What is holding memory, as flame-graph stacks in the app log
// (ios/iNaturalistReactNative/HeapProfiler.h; read them with
// scripts/heap_profile.py). Within a session the JS heap's live memory grew
// from about 50 to 330 MB and garbage collection went from 13% to over 90% of
// JS samples (js_cpu_summary, builds 1129-1130), and native malloc swung by a
// gigabyte during Audio ID, without anything saying what held it.
//
// - js_heap_profile: Hermes samples allocations for jsHeapSampleMinutes, then
//   reports the sampled objects still alive, and rests jsHeapPauseMinutes,
//   since sampling tracks every JS call and ending a window freezes the app.
//   The rest carries over from one launch to the next. A window open when the app goes to
//   the background ends there, after a full collection.
// - native_heap_profile: malloc sampling runs all the time. Besides the
//   reports it makes itself when the live estimate jumps, it reports what was
//   allocated during each JS window and is still alive, and everything alive
//   at most every 30 minutes when the footprint reaches a new high.
// - js_heap_census: once per process, on backgrounding with a JS heap of
//   CENSUS_HEAP_MB or more, every object in the heap counted by type and
//   constructor from a heap snapshot. The sampled profiles name who allocated
//   what survives; this says what it is (WeakMaps, closures, arrays of a
//   given class). The old generation's live size grew from 59 to 293 MB over
//   13 hours of one process, with young collections 81% of JS samples
//   (Dec 5-9). It also names what holds the largest single objects. The
//   snapshot pauses JS for as long as it takes.

interface HeapProfilerBinding {
  startJs: ( intervalBytes: number ) => boolean;
  stopJs: ( contextJson: string, collectFirst: boolean ) => boolean;
  startNative: ( sampleEvery: number, jumpMB: number ) => boolean;
  reportNative: ( contextJson: string, scope: "window" | "all" ) => boolean;
  census: ( contextJson: string ) => boolean;
}

const CHECK_MS = 60 * 1000;
// A native report of what was allocated since the live estimate's low point,
// once it has climbed this far above it
const NATIVE_JUMP_MB = 300;
const HIGH_WATER_REPORT_MS = 30 * 60 * 1000;
// High enough that ordinary sessions skip it: at 200 it ran in nearly every one,
// for 4-38 s each (Dec 23-25)
const CENSUS_HEAP_MB = 300;

// When the last window ended, kept so that a launch soon after one skips it
const store = new MMKV( { id: "heap-profile" } );
const WINDOW_ENDED_AT_KEY = "windowEndedAt";

let started = false;
let jsUnavailable = false;
let windowStartedAt: number | null = null;
let windowEndedAt = -Infinity;
// Ends the window on time. The 60 s check below skips while the app isn't
// active (under the system photo picker, say), and windows meant to last a
// minute ran 136-401 s (builds 1202-1203). While one is open Hermes keeps a
// tree of every JS call path it has run, which held 100-640 MB by then.
let windowTimer: ReturnType<typeof setTimeout> | null = null;
let lastHighWaterReportAt = -Infinity;
let censusTaken = false;

const binding = ( ): HeapProfilerBinding | undefined => (
  global as { __inatHeapProfiler?: HeapProfilerBinding }
).__inatHeapProfiler;

const context = ( reason: string ) => JSON.stringify( {
  reason,
  ...memoryProfileContext( ),
} );

const endWindow = ( reason: string, collectFirst: boolean ) => {
  const profiler = binding( );
  if ( !profiler || windowStartedAt === null ) return;
  windowStartedAt = null;
  if ( windowTimer !== null ) {
    clearTimeout( windowTimer );
    windowTimer = null;
  }
  windowEndedAt = Date.now( );
  store.set( WINDOW_ENDED_AT_KEY, windowEndedAt );
  profiler.stopJs( context( reason ), collectFirst );
  profiler.reportNative( context( reason ), "window" );
};

const startWindow = ( ) => {
  const profiler = binding( );
  const intervalKB = getTunable( "jsHeapSampleKB" );
  if ( !profiler || jsUnavailable || intervalKB <= 0 ) return;
  if ( profiler.startJs( intervalKB * 1024 ) ) {
    windowStartedAt = Date.now( );
    windowTimer = setTimeout(
      ( ) => endWindow( "window", false ),
      getTunable( "jsHeapSampleMinutes" ) * 60 * 1000,
    );
  } else {
    // Hermes without memory instrumentation; the native side said why
    jsUnavailable = true;
  }
};

const check = ( ) => {
  if ( AppState.currentState !== "active" ) return;
  const now = Date.now( );
  // An open window ends on its own timer (startWindow)
  if ( windowStartedAt !== null ) return;
  if ( now - windowEndedAt >= getTunable( "jsHeapPauseMinutes" ) * 60 * 1000 ) {
    startWindow( );
  }
};

const takeCensus = ( ) => {
  const profiler = binding( );
  if ( censusTaken || !profiler ) return;
  const heapMB = jsHeap( )?.heapMB ?? 0;
  if ( heapMB < CENSUS_HEAP_MB ) return;
  censusTaken = true;
  profiler.census( context( "background" ) );
};

const startHeapProfiles = ( ) => {
  // Release builds only, like the CPU profiler: a debugger owns the runtime
  // in development
  if ( started || __DEV__ ) return;
  started = true;
  const profiler = binding( );
  if ( !profiler ) {
    logger.warn( "heap_profile_unavailable" );
    return;
  }
  const sampleEvery = getTunable( "nativeHeapSampleEvery" );
  if ( sampleEvery > 0 && profiler.startNative( sampleEvery, NATIVE_JUMP_MB ) ) {
    setMemoryHighWaterListener( ( ) => {
      const now = Date.now( );
      if ( now - lastHighWaterReportAt < HIGH_WATER_REPORT_MS ) return;
      lastHighWaterReportAt = now;
      profiler.reportNative( context( "high_water" ), "all" );
    } );
  }
  AppState.addEventListener( "change", state => {
    if ( state === "background" ) {
      endWindow( "background", true );
      takeCensus( );
    } else if ( state === "active" ) {
      check( );
    }
  } );
  const lastEndedAt = store.getNumber( WINDOW_ENDED_AT_KEY );
  // A time in the future means the clock was changed since
  if ( lastEndedAt !== undefined && lastEndedAt <= Date.now( ) ) {
    windowEndedAt = lastEndedAt;
  }
  check( );
  setInterval( check, CHECK_MS );
};

export default startHeapProfiles;
