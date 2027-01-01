import { fetchTaxaBasics } from "api/taxa";
import type { ApiTaxon } from "api/types";
import { speciesIdFromTaxon } from "sharedHelpers/observationHistory";

// The most ids the API's /taxa/:ids takes in one request
const TAXA_PER_REQUEST = 30;

interface Observed { taxon?: ApiTaxon | null }

// The species a subspecies, variety etc. belongs to, or null for any other taxon
const parentSpeciesId = ( taxon?: ApiTaxon | null ) => {
  const speciesId = speciesIdFromTaxon( taxon );
  return speciesId === taxon?.id
    ? null
    : speciesId;
};

// Replaces every subspecies, variety etc. with its species. Names of species
// that aren't among the observations are looked up; if that fails, they go by
// the scientific name, which begins the subspecies' own.
const rollUpToSpecies = async <T extends Observed>(
  observations: T[],
  signal: AbortSignal,
): Promise<T[]> => {
  const known = new Map<number, ApiTaxon>( );
  observations.forEach( ( { taxon } ) => {
    if ( taxon?.id ) known.set( taxon.id, taxon );
  } );
  // Sorted so the same species make the same request, for the HTTP cache
  const missing = [...new Set( observations.flatMap( ( { taxon } ) => {
    const id = parentSpeciesId( taxon );
    return id && !known.has( id )
      ? [id]
      : [];
  } ) )].sort( ( a, b ) => a - b );
  const requests: Promise<ApiTaxon[]>[] = [];
  for ( let i = 0; i < missing.length; i += TAXA_PER_REQUEST ) {
    requests.push( fetchTaxaBasics( missing.slice( i, i + TAXA_PER_REQUEST ), { signal }, {
      fields: {
        id: true, name: true, preferred_common_name: true, iconic_taxon_name: true,
      },
    } ) );
  }
  const results = await Promise.allSettled( requests );
  if ( signal.aborted ) throw new Error( "Aborted" );
  results.forEach( result => {
    if ( result.status === "fulfilled" ) {
      result.value.forEach( taxon => { if ( taxon.id ) known.set( taxon.id, taxon ); } );
    }
  } );

  return observations.map( observation => {
    const { taxon } = observation;
    const id = parentSpeciesId( taxon );
    if ( !id ) return observation;
    return {
      ...observation,
      taxon: known.get( id ) ?? {
        id,
        name: taxon?.name?.match( /^\S+ (× )?\S+/ )?.[0] ?? taxon?.name,
        iconic_taxon_name: taxon?.iconic_taxon_name,
      },
    };
  } );
};

export default rollUpToSpecies;
