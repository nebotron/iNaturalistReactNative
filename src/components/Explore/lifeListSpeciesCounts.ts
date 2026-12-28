import { fetchTaxaObservationsCounts, MAX_TAXA_PER_SEARCH } from "api/taxa";
import { log } from "sharedHelpers/logger";
import { withRequestTimeout } from "sharedHelpers/logging";
import { zustandStorage } from "stores/useStore";

const logger = log.extend( "lifeListSpeciesCounts" );

const STORAGE_KEY = "lifeListSpeciesCounts-v1";
// Species per request. Adjustable up to MAX_TAXA_PER_SEARCH, the most the API
// returns in one page.
export const SPECIES_COUNTS_BATCH_SIZE = 200;
// Requests in flight at once, so a long life list doesn't get rate limited
const CONCURRENT_REQUESTS = 3;
// A species' total on iNaturalist moves slowly, so a week-old one still ranks
// it right, and a life list sorted by rarity again doesn't refetch everything.
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Species not refreshed for this long have left every life list; forget them.
const FORGET_AFTER_MS = 4 * MAX_AGE_MS;

// species id → [observations of it on all of iNaturalist, when that was fetched]
type StoredCounts = Record<string, [number, number]>;

const readStored = ( ): StoredCounts => {
  const raw = zustandStorage.getItem( STORAGE_KEY );
  if ( typeof raw === "string" ) {
    try {
      return JSON.parse( raw );
    } catch ( error ) {
      logger.warn( "Discarding unreadable species counts", error );
    }
  }
  return {};
};

const toMap = ( stored: StoredCounts ): Map<number, number> => new Map(
  Object.entries( stored ).map( ( [id, [count]] ) => [Number( id ), count] ),
);

// Every count saved so far, stale ones included, to sort with until a refresh
// comes back.
export const readSpeciesCounts = ( ): Map<number, number> => toMap( readStored( ) );

// Total observations on iNaturalist of each species, fetching only those not
// saved or saved over a week ago. Reports what it has after each round of
// requests, so a long list sorts as the counts come in.
export const fetchSpeciesCounts = async (
  speciesIds: number[],
  { batchSize = SPECIES_COUNTS_BATCH_SIZE, onProgress, shouldStop }: {
    batchSize?: number;
    onProgress?: ( counts: Map<number, number> ) => void;
    shouldStop?: ( ) => boolean;
  } = {},
): Promise<Map<number, number>> => {
  const stored = readStored( );
  const now = Date.now( );
  const missing = Array.from( new Set( speciesIds ) ).filter( id => {
    const saved = stored[id];
    return !saved || now - saved[1] > MAX_AGE_MS;
  } );
  if ( missing.length === 0 ) return toMap( stored );

  const perRequest = Math.max( 1, Math.min( batchSize, MAX_TAXA_PER_SEARCH ) );
  const chunks: number[][] = [];
  for ( let i = 0; i < missing.length; i += perRequest ) {
    chunks.push( missing.slice( i, i + perRequest ) );
  }
  try {
    for ( let i = 0; i < chunks.length; i += CONCURRENT_REQUESTS ) {
      if ( shouldStop?.( ) ) break;
      // eslint-disable-next-line no-await-in-loop
      const results = await Promise.all( chunks.slice( i, i + CONCURRENT_REQUESTS ).map(
        chunk => withRequestTimeout(
          {},
          requestOpts => fetchTaxaObservationsCounts( chunk, requestOpts ),
        ),
      ) );
      results.flat( ).forEach( ( taxon: { id?: number; observations_count?: number } ) => {
        if ( typeof taxon?.id === "number" && typeof taxon.observations_count === "number" ) {
          stored[taxon.id] = [taxon.observations_count, now];
        }
      } );
      onProgress?.( toMap( stored ) );
    }
  } catch ( error ) {
    logger.warn( "Could not fetch observation counts for every species", error );
  }

  Object.keys( stored ).forEach( id => {
    if ( now - stored[id][1] > FORGET_AFTER_MS ) delete stored[id];
  } );
  zustandStorage.setItem( STORAGE_KEY, JSON.stringify( stored ) );
  return toMap( stored );
};
