import { AppState } from "react-native";
import { log } from "sharedHelpers/logger";
import { memoryProfileContext } from "sharedHelpers/memoryWatermark";
import { takeObservationRewriteStats } from "sharedHelpers/observationRewriteStats";
import { realmListenerCount, realmListenersByType } from "sharedHelpers/realmListenerStats";
import { takeTaxonRewriteStats } from "sharedHelpers/taxonRewriteStats";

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
// where a high ms with a low beginMs says the write itself was slow. commitMs
// is the part spent in commitTransaction, which saves to disk; the rest is
// making the changes. Even writes that set two booleans average 17 ms (Dec
// 30-31): if that's commitMs, only fewer commits would help.
const SUMMARY_INTERVAL_MS = 10 * 60 * 1000;
const TOP_LABELS = 12;
const TOP_SCREENS = 8;
// Upper bounds of the listener counts beginMs is split by
const LISTENER_STEPS = [10, 20, 40, 80];

interface Tally {
  n: number;
  ms: number;
  maxMs: number;
  beginMs: number;
  maxBeginMs: number;
  commitMs: number;
  maxCommitMs: number;
}

let tallies = new Map<string, Tally>( );
// Time in beginTransaction by how many queries and objects were listened to
// (realmListenerStats.ts) and by screen: a wait that grows with the listeners
// says to cut listeners, not commits
interface Wait { n: number; beginMs: number }
let waitsByListeners: Record<string, Wait> = {};
let waitsByScreen: Record<string, Wait> = {};
const addWait = ( waits: Record<string, Wait>, key: string, beginMs: number ) => {
  waits[key] ??= { n: 0, beginMs: 0 };
  waits[key].n += 1;
  waits[key].beginMs += beginMs;
};
const listenerRange = ( count: number ) => {
  const step = LISTENER_STEPS.find( bound => count < bound );
  return step
    ? `<${step}`
    : `${LISTENER_STEPS[LISTENER_STEPS.length - 1]}+`;
};
let windowStart = Date.now( );
// Commits since launch, for perf_disk (diskWriteStats.ts)
let commitsTotal = 0;
export const realmCommitsTotal = ( ) => commitsTotal;

export const flushRealmWriteStats = ( now = Date.now( ) ) => {
  if ( tallies.size === 0 ) {
    windowStart = now;
    return;
  }
  let commits = 0;
  let totalMs = 0;
  let totalBeginMs = 0;
  let totalCommitMs = 0;
  tallies.forEach( tally => {
    commits += tally.n;
    totalMs += tally.ms;
    totalBeginMs += tally.beginMs;
    totalCommitMs += tally.commitMs;
  } );
  const top = [...tallies.entries( )]
    .sort( ( a, b ) => b[1].ms - a[1].ms || b[1].n - a[1].n )
    .slice( 0, TOP_LABELS )
    .map( ( [label, {
      n, ms, maxMs, beginMs, maxBeginMs, commitMs, maxCommitMs,
    }] ) => [label, {
      n,
      ms: Math.round( ms ),
      maxMs: Math.round( maxMs ),
      beginMs: Math.round( beginMs ),
      maxBeginMs: Math.round( maxBeginMs ),
      commitMs: Math.round( commitMs ),
      maxCommitMs: Math.round( maxCommitMs ),
    }] );
  logger.infoWithExtra( "realm_write_summary", {
    windowSec: Math.round( ( now - windowStart ) / 1000 ),
    commits,
    totalMs: Math.round( totalMs ),
    totalBeginMs: Math.round( totalBeginMs ),
    totalCommitMs: Math.round( totalCommitMs ),
    labels: tallies.size,
    byLabel: JSON.stringify( Object.fromEntries( top ) ),
    listeners: realmListenerCount( ),
    listenersByType: JSON.stringify( realmListenersByType( ) ),
    waitsByListeners: JSON.stringify( waitsByListeners ),
    waitsByScreen: JSON.stringify( Object.fromEntries(
      Object.entries( waitsByScreen )
        .sort( ( a, b ) => b[1].beginMs - a[1].beginMs )
        .slice( 0, TOP_SCREENS ),
    ) ),
    ...takeObservationRewriteStats( ),
    ...takeTaxonRewriteStats( ),
  } );
  waitsByListeners = {};
  waitsByScreen = {};
  tallies = new Map( );
  windowStart = now;
};

export const recordRealmWrite = (
  description: string,
  ms: number,
  beginMs = 0,
  commitMs = 0,
  now = Date.now( ),
) => {
  const tally = tallies.get( description ) ?? {
    n: 0, ms: 0, maxMs: 0, beginMs: 0, maxBeginMs: 0, commitMs: 0, maxCommitMs: 0,
  };
  commitsTotal += 1;
  tally.n += 1;
  tally.ms += ms;
  tally.maxMs = Math.max( tally.maxMs, ms );
  tally.beginMs += beginMs;
  tally.maxBeginMs = Math.max( tally.maxBeginMs, beginMs );
  tally.commitMs += commitMs;
  tally.maxCommitMs = Math.max( tally.maxCommitMs, commitMs );
  tallies.set( description, tally );
  addWait( waitsByListeners, listenerRange( realmListenerCount( ) ), beginMs );
  addWait( waitsByScreen, memoryProfileContext( ).screen, beginMs );
  if ( now - windowStart >= SUMMARY_INTERVAL_MS ) flushRealmWriteStats( now );
};

// Backgrounding may be the last chance before the process is killed
AppState.addEventListener( "change", state => {
  if ( state === "background" ) flushRealmWriteStats( );
} );
