import type { ApiObservation } from "api/types";
import { useMemo, useState } from "react";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import { sortByTaxonomy } from "sharedHelpers/taxonomicSort";
import { sortBySubjectDistance } from "sharedHooks/useSubjectDistances";
import { useLineages } from "sharedHooks/useTaxonomicLineages";

interface Options {
  // Still loading results to sort, so there's no order to show yet
  holding: boolean;
  loaded: ApiObservation[];
  searchKey: string;
  sortBy: OBSERVATIONS_SORT;
  subjectDistances: Map<string, number>;
}

// Puts observations to identify in the orders the API can't sort by. An observation keeps its
// place once it has one: later pages go after it, and names or distances that turn up later
// don't move it, so the observation on screen never changes under the user's finger.
const useIdentifyOrder = ( {
  holding, loaded, searchKey, sortBy, subjectDistances,
}: Options ): ApiObservation[] => {
  const byTaxonomy = sortBy === OBSERVATIONS_SORT.TAXONOMY;
  const bySubjectDistance = sortBy === OBSERVATIONS_SORT.SUBJECT_DISTANCE_NEAREST;
  const taxa = useMemo( ( ) => ( byTaxonomy
    ? loaded.flatMap( ( { uuid, taxon } ) => ( taxon?.id
      ? [{ key: uuid, taxon: { ...taxon, id: taxon.id } }]
      : [] ) )
    : [] ), [byTaxonomy, loaded] );
  // Missing names aren't fetched, since they'd arrive after the order is settled
  const lineages = useLineages( taxa, byTaxonomy, false );

  const key = `${sortBy}:${searchKey}`;
  const [placed, setPlaced] = useState<{
    key: string;
    loaded: ApiObservation[];
    observations: ApiObservation[];
  }>( { key, loaded: [], observations: [] } );

  if ( !byTaxonomy && !bySubjectDistance ) return loaded;
  if ( holding ) return [];
  if ( placed.key === key && placed.loaded === loaded ) return placed.observations;

  const before = placed.key === key
    ? placed.observations
    : [];
  const beforeUuids = new Set( before.map( ( { uuid } ) => uuid ) );
  const added = loaded.filter( ( { uuid } ) => !beforeUuids.has( uuid ) );
  const observations = [
    ...before,
    ...( byTaxonomy
      ? sortByTaxonomy( added, lineages )
      : sortBySubjectDistance( added, subjectDistances ) ),
  ];
  // Set while rendering rather than in an effect, so results are never missing for a render
  setPlaced( { key, loaded, observations } );
  return observations;
};

export default useIdentifyOrder;
