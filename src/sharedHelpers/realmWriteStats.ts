import { AppState } from "react-native";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "realmWriteStats" );

// Realm write transactions by description, logged as one realm_write_summary
// line at most every SUMMARY_INTERVAL_MS. MetricKit reports disk writes per
// screen (Suggestions 272 MB/min, PhotoLibrary 262, ImageCropEditor 151, Nov
// 21-27) but not what wrote them, and the CPU profiles spend ~3% of JS samples
// in Realm_begin/commit_transaction without saying whose. A label with many
// commits is a candidate for batching; one with a high ms total is a candidate
// for skipping unchanged writes. beginMs is the part spent in
// beginTransaction, waiting for the write lock: up to half the JS samples of
// some slow screen transitions sat there (perf_transition_js, Dec 3-5), and a
// high beginMs says another writer or the last commit's flush held the lock,
// where a high ms with a low beginMs says the write itself was slow.
const SUMMARY_INTERVAL_MS = 10 * 60 * 1000;
const TOP_LABELS = 12;

interface Tally {
  n: number;
  ms: number;
  maxMs: number;
  beginMs: number;
  maxBeginMs: number;
}

let tallies = new Map<string, Tally>( );
let windowStart = Date.now( );
// Commits since launch, for perf_disk (diskWriteStats.ts)
let commitsTotal = 0;
export const realmCommitsTotal = ( ) => commitsTotal;

// Observations upsertRemoteObservations rewrote, and how many of those had the
// same payload as an earlier write this session but not the last one: list and
// detail fetches ask for different fields, so taking turns they always look
// changed (unchangedRemoteObservations.ts). A high share says that keeping a
// hash per kind of fetch is worth building.
let obsRewritten = 0;
let obsAlternated = 0;
export const noteObservationsRewritten = ( rewritten: number, alternated: number ) => {
  obsRewritten += rewritten;
  obsAlternated += alternated;
};

export const flushRealmWriteStats = ( now = Date.now( ) ) => {
  if ( tallies.size === 0 ) {
    windowStart = now;
    return;
  }
  let commits = 0;
  let totalMs = 0;
  let totalBeginMs = 0;
  tallies.forEach( tally => {
    commits += tally.n;
    totalMs += tally.ms;
    totalBeginMs += tally.beginMs;
  } );
  const top = [...tallies.entries( )]
    .sort( ( a, b ) => b[1].ms - a[1].ms || b[1].n - a[1].n )
    .slice( 0, TOP_LABELS )
    .map( ( [label, {
      n, ms, maxMs, beginMs, maxBeginMs,
    }] ) => [label, {
      n,
      ms: Math.round( ms ),
      maxMs: Math.round( maxMs ),
      beginMs: Math.round( beginMs ),
      maxBeginMs: Math.round( maxBeginMs ),
    }] );
  logger.infoWithExtra( "realm_write_summary", {
    windowSec: Math.round( ( now - windowStart ) / 1000 ),
    commits,
    totalMs: Math.round( totalMs ),
    totalBeginMs: Math.round( totalBeginMs ),
    labels: tallies.size,
    byLabel: JSON.stringify( Object.fromEntries( top ) ),
    obsRewritten,
    obsAlternated,
  } );
  obsRewritten = 0;
  obsAlternated = 0;
  tallies = new Map( );
  windowStart = now;
};

export const recordRealmWrite = (
  description: string,
  ms: number,
  beginMs = 0,
  now = Date.now( ),
) => {
  const tally = tallies.get( description ) ?? {
    n: 0, ms: 0, maxMs: 0, beginMs: 0, maxBeginMs: 0,
  };
  commitsTotal += 1;
  tally.n += 1;
  tally.ms += ms;
  tally.maxMs = Math.max( tally.maxMs, ms );
  tally.beginMs += beginMs;
  tally.maxBeginMs = Math.max( tally.maxBeginMs, beginMs );
  tallies.set( description, tally );
  if ( now - windowStart >= SUMMARY_INTERVAL_MS ) flushRealmWriteStats( now );
};

// Backgrounding may be the last chance before the process is killed
AppState.addEventListener( "change", state => {
  if ( state === "background" ) flushRealmWriteStats( );
} );
