import { fetchTaxaBasics } from "api/taxa";
import type { ApiOpts, ApiUntypedParams } from "api/types";
import type { TreeTaxon } from "components/TaxonDetails/TaxonTreeRow";
import { taxonLineageIds } from "sharedHelpers/taxonomicSort";

// The most ids the API's /taxa/:ids takes in one request
const TAXA_PER_REQUEST = 30;

export type ComparedTaxon = TreeTaxon & { ancestor_ids?: number[] };

export interface Comparison {
  // In the order they were asked for
  taxa: ComparedTaxon[];
  // Those and all their ancestors
  taxaById: Map<number, TreeTaxon>;
}

const fetchComparison = async (
  taxonIds: number[],
  params: ApiUntypedParams,
  opts: ApiOpts,
): Promise<Comparison> => {
  const fetchTaxa = async ( ids: number[] ): Promise<ComparedTaxon[]> => {
    const requests: Promise<ComparedTaxon[]>[] = [];
    for ( let i = 0; i < ids.length; i += TAXA_PER_REQUEST ) {
      requests.push( fetchTaxaBasics( ids.slice( i, i + TAXA_PER_REQUEST ), opts, params ) );
    }
    return ( await Promise.all( requests ) ).flat( );
  };

  const fetched = await fetchTaxa( taxonIds );
  const taxa = taxonIds
    .map( taxonId => fetched.find( ( { id } ) => id === taxonId ) )
    .filter( ( taxon ): taxon is ComparedTaxon => !!taxon );
  if ( taxa.length < taxonIds.length ) throw new Error( "Couldn't fetch all taxa to compare" );

  const ancestorIds = [...new Set( taxa.flatMap( taxonLineageIds ) )]
    .filter( id => !taxonIds.includes( id ) );
  const ancestors = await fetchTaxa( ancestorIds );
  return {
    taxa,
    taxaById: new Map( [...ancestors, ...taxa].map( taxon => [taxon.id, taxon] ) ),
  };
};

export default fetchComparison;
