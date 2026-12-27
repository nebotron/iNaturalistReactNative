import { fetchTaxaBasics } from "api/taxa";
import type { ApiOpts, ApiUntypedParams } from "api/types";
import type { TreeTaxon } from "components/TaxonDetails/TaxonTreeRow";
import { taxonLineageIds } from "sharedHelpers/taxonomicSort";
import { sharedLineageIds } from "sharedHelpers/taxonRelationship";

// The most ids the API's /taxa/:ids takes in one request
const TAXA_PER_REQUEST = 30;

type ComparedTaxon = TreeTaxon & { ancestor_ids?: number[] };

export interface Comparison {
  taxon: ComparedTaxon;
  otherTaxon: ComparedTaxon;
  // Everything both are in, broadest first. Ends with one of the two when it contains the other
  shared: TreeTaxon[];
  // From just below what they share down to each taxon, which is last
  branch: TreeTaxon[];
  otherBranch: TreeTaxon[];
}

const fetchComparison = async (
  taxonId: number,
  otherTaxonId: number,
  params: ApiUntypedParams,
  opts: ApiOpts,
): Promise<Comparison> => {
  const pair: ComparedTaxon[] = await fetchTaxaBasics( [taxonId, otherTaxonId], opts, params );
  const taxon = pair.find( ( { id } ) => id === taxonId );
  const otherTaxon = pair.find( ( { id } ) => id === otherTaxonId );
  if ( !taxon || !otherTaxon ) throw new Error( "Couldn't fetch both taxa to compare" );

  const lineageIds = taxonLineageIds( taxon );
  const otherLineageIds = taxonLineageIds( otherTaxon );
  const sharedIds = sharedLineageIds( taxon, otherTaxon );
  const ancestorIds = [...new Set( [...lineageIds, ...otherLineageIds] )]
    .filter( id => id !== taxonId && id !== otherTaxonId );
  const requests: Promise<TreeTaxon[]>[] = [];
  for ( let i = 0; i < ancestorIds.length; i += TAXA_PER_REQUEST ) {
    requests.push(
      fetchTaxaBasics( ancestorIds.slice( i, i + TAXA_PER_REQUEST ), opts, params ),
    );
  }
  const ancestors = ( await Promise.all( requests ) ).flat( );
  const taxaById = new Map<number, TreeTaxon>(
    [...ancestors, ...pair].map( step => [step.id, step] ),
  );
  const toTaxa = ( ids: number[] ) => ids
    .map( id => taxaById.get( id ) )
    .filter( ( step ): step is TreeTaxon => !!step );
  const isShared = new Set( sharedIds );
  return {
    taxon,
    otherTaxon,
    shared: toTaxa( sharedIds ),
    branch: toTaxa( lineageIds.filter( id => !isShared.has( id ) ) ),
    otherBranch: toTaxa( otherLineageIds.filter( id => !isShared.has( id ) ) ),
  };
};

export default fetchComparison;
