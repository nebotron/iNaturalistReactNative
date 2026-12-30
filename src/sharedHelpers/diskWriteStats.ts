import { AppState, NativeModules } from "react-native";
import { httpCacheWrittenChars } from "sharedHelpers/httpCache";
import { log } from "sharedHelpers/logger";
import { memoryWorkCounts } from "sharedHelpers/memoryWatermark";
import { logNetworkStats, startNetworkStats } from "sharedHelpers/networkStats";
import { realmCommitsTotal } from "sharedHelpers/realmWriteStats";

const logger = log.extend( "diskWriteStats" );

// What the app writes to disk, by screen, as one perf_disk line at most every
// SUMMARY_INTERVAL_MS and on backgrounding. MetricKit reports writes per screen
// once a day and not what wrote them: My Observations 252 MB/min, PhotoLibrary
// 188 MB/min (Nov 29 - Dec 8), while the writers already measured account for
// little of it (the HTTP cache wrote 221 MB in 64 h, and every Realm commit
// took about 2 minutes in 56 h). The bytes come from the process's own
// counters (ImageCropper.diskWrites), read at each screen change, so each
// screen is charged what was written while it was shown; alongside are what
// the writers we count did in the same window, so whatever they don't explain
// is left for another writer: the image caches, uploads' resized photos,
// MMKV, logs.
const SUMMARY_INTERVAL_MS = 10 * 60 * 1000;
const TOP_SCREENS = 12;
const BACKGROUND = "Background";

interface DiskWrites { logicalMB: number; diskMB: number }

const { ImageCropper } = NativeModules as {
  ImageCropper?: { diskWrites?: ( ) => Promise<DiskWrites | null> };
};

interface ScreenTally { logicalMB: number; diskMB: number; sec: number }

// Counts that rise with work that writes, sampled at the window's ends
interface WriterCounts {
  realmCommits: number;
  httpCacheChars: number;
  cropImages: number;
  resizeImages: number;
  cropPrepares: number;
}

const writerCounts = ( ): WriterCounts => {
  const work = memoryWorkCounts( );
  return {
    realmCommits: realmCommitsTotal( ),
    httpCacheChars: httpCacheWrittenChars( ),
    cropImages: work.cropImageStarted ?? 0,
    resizeImages: work.resizeImageStarted ?? 0,
    cropPrepares: work.cropPrepareStarted ?? 0,
  };
};

let started = false;
let screen = "unknown";
let last: { writes: DiskWrites; at: number } | null = null;
let tallies = new Map<string, ScreenTally>( );
let windowStart = Date.now( );
let windowCounts = writerCounts( );
// Reads in flight run one after another, so each delta lands on the screen
// that was shown while it accrued
let reading: Promise<void> = Promise.resolve( );

const round = ( value: number ) => Math.round( value * 10 ) / 10;

// Charges what was written since the last read to the screen shown until now
const charge = async ( ) => {
  const writes = await ImageCropper?.diskWrites?.( ).catch( ( ) => null );
  if ( !writes ) return;
  const now = Date.now( );
  if ( last ) {
    const tally = tallies.get( screen ) ?? { logicalMB: 0, diskMB: 0, sec: 0 };
    tally.logicalMB += Math.max( writes.logicalMB - last.writes.logicalMB, 0 );
    tally.diskMB += Math.max( writes.diskMB - last.writes.diskMB, 0 );
    tally.sec += ( now - last.at ) / 1000;
    tallies.set( screen, tally );
  }
  last = { writes, at: now };
};

const flush = ( ) => {
  const now = Date.now( );
  const counts = writerCounts( );
  if ( tallies.size > 0 ) {
    let logicalMB = 0;
    let diskMB = 0;
    tallies.forEach( tally => {
      logicalMB += tally.logicalMB;
      diskMB += tally.diskMB;
    } );
    const byScreen = [...tallies.entries( )]
      .sort( ( a, b ) => b[1].logicalMB - a[1].logicalMB )
      .slice( 0, TOP_SCREENS )
      .map( ( [name, tally] ) => [name, {
        logicalMB: round( tally.logicalMB ),
        diskMB: round( tally.diskMB ),
        sec: Math.round( tally.sec ),
      }] );
    logger.infoWithExtra( "perf_disk", {
      windowSec: Math.round( ( now - windowStart ) / 1000 ),
      logicalMB: round( logicalMB ),
      diskMB: round( diskMB ),
      byScreen: JSON.stringify( Object.fromEntries( byScreen ) ),
      realmCommits: counts.realmCommits - windowCounts.realmCommits,
      httpCacheMB: round( ( counts.httpCacheChars - windowCounts.httpCacheChars ) / 1048576 ),
      cropImages: counts.cropImages - windowCounts.cropImages,
      resizeImages: counts.resizeImages - windowCounts.resizeImages,
      cropPrepares: counts.cropPrepares - windowCounts.cropPrepares,
    } );
  }
  tallies = new Map( );
  windowStart = now;
  windowCounts = counts;
  // On the same schedule, what the app downloaded
  logNetworkStats( );
};

const read = ( then?: ( ) => void ) => {
  reading = reading.then( charge ).then( then ).catch( ( ) => undefined );
  return reading;
};

// At each screen change: charges the screen being left, then shows the next
export const noteScreenDisk = ( screenName?: string ) => {
  if ( !started || !screenName || screenName === screen ) return;
  read( ( ) => {
    screen = screenName;
    if ( Date.now( ) - windowStart >= SUMMARY_INTERVAL_MS ) flush( );
  } );
};

export const startDiskWriteStats = ( screenName?: string ) => {
  if ( started || !ImageCropper?.diskWrites ) return;
  started = true;
  if ( screenName ) screen = screenName;
  startNetworkStats( );
  read( );
  setInterval( ( ) => read( flush ), SUMMARY_INTERVAL_MS );
  // Backgrounding may be the last chance before the process is killed
  // Time in the background goes to "Background", as MetricKit's does
  let foregroundScreen = screen;
  AppState.addEventListener( "change", state => {
    if ( state === "background" ) {
      read( ( ) => {
        flush( );
        if ( screen !== BACKGROUND ) foregroundScreen = screen;
        screen = BACKGROUND;
      } );
    } else if ( state === "active" ) {
      read( ( ) => {
        if ( screen === BACKGROUND ) screen = foregroundScreen;
      } );
    }
  } );
};
