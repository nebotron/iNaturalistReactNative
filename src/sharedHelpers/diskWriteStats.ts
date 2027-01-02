import { stat } from "@dr.pogodin/react-native-fs";
import { AppState, NativeModules } from "react-native";
import { countMmkvWrites, diskWriterTotals } from "sharedHelpers/diskWriters";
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
// the writers we count did in the same window. Each screen also names what wrote
// the most while it was shown ("by", in MB) and its Realm commits. Realm writes
// through mapped memory, so its bytes can't be counted: they're in what's left of
// diskMB, with the Realm file's size and growth to go by.
// Over half of what Explore wrote had no known writer (327 of 591 MB, Jan 1), so
// changedFolders says where files were written, whoever wrote them: "new" is the MB
// of files created in the window, and "changed" the size of older ones, any part of
// which may have been written. Files deleted again since aren't seen.
// gpuSec is the GPU's time on the app's work, which comes from the same reading.
const SUMMARY_INTERVAL_MS = 10 * 60 * 1000;
// Less than this isn't worth a line: it's counted in the next one instead
const MIN_LOGGED_MB = 1;
const TOP_SCREENS = 12;
const BACKGROUND = "Background";

const TOP_WRITERS = 6;
const TOP_FOLDERS = 10;
const MB = 1048576;

interface DiskWrites {
  logicalMB: number;
  diskMB: number;
  // Bytes since launch by native writer (not from older builds)
  writers?: Record<string, number>;
  // GPU time since launch (not from older builds)
  gpuSec?: number;
}

interface ChangedFolders {
  folders: Record<string, { files: number; newBytes: number; changedBytes: number }>;
  // Ran out of time before seeing every file
  cut: boolean;
}

const { ImageCropper, StorageFiles } = NativeModules as {
  ImageCropper?: { diskWrites?: ( ) => Promise<DiskWrites | null> };
  // Missing from Android and older builds
  StorageFiles?: { changedFolders?: ( since: number ) => Promise<ChangedFolders> };
};

interface ScreenTally {
  logicalMB: number;
  diskMB: number;
  sec: number;
  gpuSec?: number;
  commits: number;
  // Bytes by writer
  by: Record<string, number>;
}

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
let last: {
  writes: DiskWrites;
  writers: Record<string, number>;
  commits: number;
  at: number;
} | null = null;
let realmPath: string | undefined;
let lastRealmBytes: number | null = null;
let tallies = new Map<string, ScreenTally>( );
let windowStart = Date.now( );
let flushedAt = windowStart;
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
  const writers = { ...writes.writers, ...diskWriterTotals( ) };
  const commits = realmCommitsTotal( );
  if ( last ) {
    const tally = tallies.get( screen ) ?? {
      logicalMB: 0, diskMB: 0, sec: 0, commits: 0, by: {},
    };
    const before = last.writers;
    Object.entries( writers ).forEach( ( [writer, bytes] ) => {
      tally.by[writer] = ( tally.by[writer] ?? 0 ) + bytes - ( before[writer] ?? 0 );
    } );
    tally.commits += commits - last.commits;
    tally.logicalMB += Math.max( writes.logicalMB - last.writes.logicalMB, 0 );
    tally.diskMB += Math.max( writes.diskMB - last.writes.diskMB, 0 );
    tally.sec += ( now - last.at ) / 1000;
    if ( writes.gpuSec !== undefined ) {
      tally.gpuSec = ( tally.gpuSec ?? 0 )
        + Math.max( writes.gpuSec - ( last.writes.gpuSec ?? 0 ), 0 );
    }
    tallies.set( screen, tally );
  }
  last = {
    writes, writers, commits, at: now,
  };
};

const topWritersMB = ( by: Record<string, number> ) => Object.fromEntries(
  Object.entries( by )
    .map( ( [writer, bytes] ) => [writer, round( bytes / MB )] as const )
    .filter( ( [, megabytes] ) => megabytes > 0 )
    .sort( ( a, b ) => b[1] - a[1] )
    .slice( 0, TOP_WRITERS ),
);

// The Realm file's size, and its growth since this was last read
const readRealmSize = async ( ) => {
  if ( !realmPath ) return {};
  const file = await stat( realmPath ).catch( ( ) => null );
  if ( !file ) return {};
  const bytes = Number( file.size );
  const grown = lastRealmBytes === null
    ? 0
    : bytes - lastRealmBytes;
  lastRealmBytes = bytes;
  return { realmMB: round( bytes / MB ), realmGrowthMB: round( grown / MB ) };
};

const readChangedFolders = async ( since: number ) => {
  const found = await StorageFiles?.changedFolders?.( since ).catch( ( ) => null );
  if ( !found ) return {};
  const folders = Object.entries( found.folders )
    .sort( ( [, a], [, b] ) => b.newBytes + b.changedBytes - a.newBytes - a.changedBytes )
    .slice( 0, TOP_FOLDERS )
    .map( ( [folder, { files, newBytes, changedBytes }] ) => [folder, {
      files, new: round( newBytes / MB ), changed: round( changedBytes / MB ),
    }] );
  return {
    changedFolders: JSON.stringify( Object.fromEntries( folders ) ),
    ...( found.cut && { changedFoldersCut: true } ),
  };
};

const flush = async ( ) => {
  flushedAt = Date.now( );
  // On the same schedule, what the app downloaded
  logNetworkStats( );
  let logicalMB = 0;
  let diskMB = 0;
  tallies.forEach( tally => {
    logicalMB += tally.logicalMB;
    diskMB += tally.diskMB;
  } );
  if ( Math.max( logicalMB, diskMB ) >= MIN_LOGGED_MB ) {
    const realmSize = await readRealmSize( );
    const changedFolders = await readChangedFolders( windowStart );
    const now = Date.now( );
    const counts = writerCounts( );
    const byScreen = [...tallies.entries( )]
      .sort( ( a, b ) => b[1].logicalMB - a[1].logicalMB )
      .slice( 0, TOP_SCREENS )
      .map( ( [name, tally] ) => [name, {
        logicalMB: round( tally.logicalMB ),
        diskMB: round( tally.diskMB ),
        sec: Math.round( tally.sec ),
        ...( tally.gpuSec !== undefined && { gpuSec: round( tally.gpuSec ) } ),
        commits: tally.commits,
        by: topWritersMB( tally.by ),
      }] );
    logger.infoWithExtra( "perf_disk", {
      windowSec: Math.round( ( now - windowStart ) / 1000 ),
      logicalMB: round( logicalMB ),
      diskMB: round( diskMB ),
      byScreen: JSON.stringify( Object.fromEntries( byScreen ) ),
      realmCommits: counts.realmCommits - windowCounts.realmCommits,
      ...realmSize,
      ...changedFolders,
      httpCacheMB: round( ( counts.httpCacheChars - windowCounts.httpCacheChars ) / MB ),
      cropImages: counts.cropImages - windowCounts.cropImages,
      resizeImages: counts.resizeImages - windowCounts.resizeImages,
      cropPrepares: counts.cropPrepares - windowCounts.cropPrepares,
    } );
    tallies = new Map( );
    windowStart = now;
    windowCounts = counts;
  }
};

const read = ( then?: ( ) => void | Promise<void> ) => {
  reading = reading.then( charge ).then( then ).catch( ( ) => undefined );
  return reading;
};

// At each screen change: charges the screen being left, then shows the next
export const noteScreenDisk = ( screenName?: string ) => {
  if ( !started || !screenName || screenName === screen ) return;
  read( async ( ) => {
    screen = screenName;
    if ( Date.now( ) - flushedAt >= SUMMARY_INTERVAL_MS ) await flush( );
  } );
};

export const startDiskWriteStats = ( screenName?: string, realmFile?: string ) => {
  if ( started || !ImageCropper?.diskWrites ) return;
  started = true;
  if ( screenName ) screen = screenName;
  realmPath = realmFile;
  countMmkvWrites( );
  startNetworkStats( );
  read( async ( ) => { await readRealmSize( ); } );
  setInterval( ( ) => read( flush ), SUMMARY_INTERVAL_MS );
  // Backgrounding may be the last chance before the process is killed
  // Time in the background goes to "Background", as MetricKit's does
  let foregroundScreen = screen;
  AppState.addEventListener( "change", state => {
    if ( state === "background" ) {
      read( async ( ) => {
        await flush( );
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
