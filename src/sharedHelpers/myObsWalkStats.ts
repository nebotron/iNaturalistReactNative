import { AppState } from "react-native";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "myObsWalkStats" );

// How often My Observations reads through every observation, by which hook, as
// one perf_myobs_walk line at most every SUMMARY_INTERVAL_MS. Each import saves
// its observations in the background with My Observations mounted, and the
// profiles of leaving Group Photos put about half the JS samples in these
// walks, but Realm folds commits made close together into one notification,
// so the profiles can't say how many walks an import of N observations costs.
// That decides whether saving a whole import batch in one write would pay off.
const SUMMARY_INTERVAL_MS = 60 * 1000;

interface Tally {
  // Full reads of every item
  walks: number;
  ms: number;
  maxMs: number;
  // Change sets folded in without a full read (useLocalObservationIds)
  updates: number;
  // The most items a walk read
  maxItems: number;
}

let tallies = new Map<string, Tally>( );
let windowStart = Date.now( );

const tallyFor = ( name: string ) => {
  const tally = tallies.get( name )
    ?? {
      walks: 0, ms: 0, maxMs: 0, updates: 0, maxItems: 0,
    };
  tallies.set( name, tally );
  return tally;
};

export const flushMyObsWalkStats = ( now = Date.now( ) ) => {
  if ( tallies.size > 0 ) {
    logger.infoWithExtra( "perf_myobs_walk", {
      windowSec: Math.round( ( now - windowStart ) / 1000 ),
      byHook: JSON.stringify( Object.fromEntries( [...tallies.entries( )].map(
        ( [name, tally] ) => [name, {
          ...tally,
          ms: Math.round( tally.ms ),
          maxMs: Math.round( tally.maxMs ),
        }],
      ) ) ),
    } );
  }
  tallies = new Map( );
  windowStart = now;
};

const maybeFlush = ( now: number ) => {
  if ( now - windowStart >= SUMMARY_INTERVAL_MS ) flushMyObsWalkStats( now );
};

export const recordMyObsWalk = ( name: string, ms: number, items: number, now = Date.now( ) ) => {
  const tally = tallyFor( name );
  tally.walks += 1;
  tally.ms += ms;
  tally.maxMs = Math.max( tally.maxMs, ms );
  tally.maxItems = Math.max( tally.maxItems, items );
  maybeFlush( now );
};

export const recordMyObsUpdate = ( name: string, now = Date.now( ) ) => {
  tallyFor( name ).updates += 1;
  maybeFlush( now );
};

// Backgrounding may be the last chance before the process is killed
AppState.addEventListener( "change", state => {
  if ( state === "background" ) flushMyObsWalkStats( );
} );
