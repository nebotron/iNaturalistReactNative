import { fetchSimilarSpecies } from "api/identifications";
import { searchTaxa } from "api/taxa";
import type { ApiOpts, ApiTaxon } from "api/types";
import shuffle from "lodash/shuffle";
import { useMemo } from "react";
import Taxon from "realmModels/Taxon";
import { useAuthenticatedQuery } from "sharedHooks";

const LOOKALIKE_COUNT = 2;

// The taxa most often confused with this one, topped up with the most observed
// species in its genus, then its family, when too few are known.
const fetchLookalikes = async ( taxon: ApiTaxon, opts: ApiOpts ): Promise<ApiTaxon[]> => {
  const lookalikes: ApiTaxon[] = [];
  const add = ( candidates: ApiTaxon[] ) => candidates.forEach( candidate => {
    const { id, ancestor_ids: ancestorIds, rank_level: rankLevel } = candidate;
    if (
      lookalikes.length < LOOKALIKE_COUNT
      && id != null
      && id !== taxon.id
      && rankLevel != null
      && rankLevel <= Taxon.SPECIES_LEVEL
      // A parent species or a subspecies of the taxon isn't a lookalike:
      // choosing it wouldn't be wrong
      && !taxon.ancestor_ids?.includes( id )
      && !( taxon.id && ancestorIds?.includes( taxon.id ) )
      && !lookalikes.some( lookalike => lookalike.id === id )
    ) lookalikes.push( candidate );
  } );

  const similar = await fetchSimilarSpecies( taxon.id as number, {}, opts );
  const similarResults = similar && "results" in similar
    ? similar.results
    : [];
  add( ( similarResults ?? [] ).map( result => result.taxon ) );
  if ( lookalikes.length >= LOOKALIKE_COUNT || !taxon.ancestor_ids?.length ) return lookalikes;

  const groups: ApiTaxon[] = await searchTaxa( {
    id: taxon.ancestor_ids.join( "," ),
    rank: "genus,family",
  }, opts );
  for ( const rank of ["genus", "family"] ) {
    const group = groups.find( ancestor => ancestor.rank === rank );
    if ( group && lookalikes.length < LOOKALIKE_COUNT ) {
      // The family is only needed if the genus wasn't enough
      // eslint-disable-next-line no-await-in-loop
      add( await searchTaxa( {
        taxon_id: group.id,
        rank: "species",
        order_by: "observations_count",
        order: "desc",
        // Some may be the taxon itself or already chosen
        per_page: 10,
      }, opts ) );
    }
  }
  return lookalikes;
};

const useLookalikes = ( taxon?: ApiTaxon ) => useAuthenticatedQuery(
  ["identifyLookalikes", taxon?.id],
  optsWithAuth => fetchLookalikes( taxon as ApiTaxon, optsWithAuth ),
  {
    enabled: !!taxon?.id,
    staleTime: Infinity,
    // Showing cached results and then replacing them with the latest could
    // swap the buttons as one is being tapped
    cacheFirst: false,
  },
);

// The taxon to agree with among its most common lookalikes, in random order.
// Undefined until the lookalikes are known, so the taxon is never the only
// button just because they're still loading. nextTaxon is the one likely to be
// asked about next, whose lookalikes are loaded ahead.
const useIdentifyOptions = (
  observationUuid?: string,
  taxon?: ApiTaxon,
  nextTaxon?: ApiTaxon,
) => {
  const { data, isError } = useLookalikes( taxon );
  useLookalikes( nextTaxon );

  const options = useMemo(
    ( ) => ( taxon && data
      ? shuffle( [taxon, ...data] )
      : undefined ),
    // Keep the order for as long as it's the same question: the taxon is a new
    // object whenever the observations load again
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [observationUuid, taxon?.id, data],
  );

  return { options, isError };
};

export default useIdentifyOptions;
