import type { SimilarSpeciesResponse } from "api/identifications";
import { fetchSimilarSpecies } from "api/identifications";
import type { ApiTaxon } from "api/types";
import shuffle from "lodash/shuffle";
import { useMemo } from "react";
import Taxon from "realmModels/Taxon";
import { useAuthenticatedQuery } from "sharedHooks";

const LOOKALIKE_COUNT = 2;

// The taxa most often confused with this one. A parent species or a subspecies
// of the taxon isn't a lookalike: choosing it wouldn't be wrong.
const lookalikesOf = ( taxon: ApiTaxon, similar?: SimilarSpeciesResponse ): ApiTaxon[] => (
  ( similar?.results ?? [] )
    .map( result => result.taxon )
    .filter( ( { id, ancestor_ids: ancestorIds, rank_level: rankLevel } ) => (
      id != null
      && id !== taxon.id
      && rankLevel != null
      && rankLevel <= Taxon.SPECIES_LEVEL
      && !taxon.ancestor_ids?.includes( id )
      && !( taxon.id && ancestorIds?.includes( taxon.id ) )
    ) )
    .slice( 0, LOOKALIKE_COUNT )
);

const useSimilarSpecies = ( taxonId?: number ) => useAuthenticatedQuery(
  ["fetchSimilarSpecies", taxonId],
  optsWithAuth => fetchSimilarSpecies( taxonId as number, optsWithAuth ),
  {
    enabled: !!taxonId,
    staleTime: Infinity,
    // Showing cached results and then replacing them with the latest could
    // swap the buttons as one is being tapped
    cacheFirst: false,
  },
);

// The taxon to agree with among its most common lookalikes, in random order.
// Undefined until the lookalikes are known, so the taxon is never the only
// button just because they're still loading. nextTaxonId is the taxon likely to
// be asked about next, whose lookalikes are loaded ahead.
const useIdentifyOptions = (
  observationUuid?: string,
  taxon?: ApiTaxon,
  nextTaxonId?: number,
) => {
  const { data, isError } = useSimilarSpecies( taxon?.id );
  useSimilarSpecies( nextTaxonId );

  const options = useMemo(
    ( ) => ( taxon && data
      ? shuffle( [taxon, ...lookalikesOf( taxon, data )] )
      : undefined ),
    // Keep the order for as long as it's the same question: the taxon is a new
    // object whenever the observations load again
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [observationUuid, taxon?.id, data],
  );

  return { options, isError };
};

export default useIdentifyOptions;
