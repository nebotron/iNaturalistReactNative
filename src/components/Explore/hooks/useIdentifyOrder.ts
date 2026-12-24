import type { ApiObservation } from "api/types";
import { useState } from "react";
import { sortBySubjectDistance } from "sharedHooks/useSubjectDistances";

interface Options {
  // Still loading results to sort, so there's no order to show yet
  holding: boolean;
  loaded: ApiObservation[];
  searchKey: string;
  // null to keep the order the API returned
  subjectDistances: Map<string, number> | null;
}

// Puts observations to identify in order of subject distance, which the API can't sort by. An
// observation keeps its place once it has one: later pages go after it, and distances that turn
// up later don't move it, so the observation on screen never changes under the user's finger.
const useIdentifyOrder = ( {
  holding, loaded, searchKey, subjectDistances,
}: Options ): ApiObservation[] => {
  const [placed, setPlaced] = useState<{
    searchKey: string;
    loaded: ApiObservation[];
    observations: ApiObservation[];
  }>( { searchKey, loaded: [], observations: [] } );

  if ( !subjectDistances ) return loaded;
  if ( holding ) return [];
  const sameSearch = placed.searchKey === searchKey;
  if ( sameSearch && placed.loaded === loaded ) return placed.observations;

  const before = sameSearch
    ? placed.observations
    : [];
  const beforeUuids = new Set( before.map( ( { uuid } ) => uuid ) );
  const added = loaded.filter( ( { uuid } ) => !beforeUuids.has( uuid ) );
  const observations = [...before, ...sortBySubjectDistance( added, subjectDistances )];
  // Set while rendering rather than in an effect, so results are never missing for a render
  setPlaced( { searchKey, loaded, observations } );
  return observations;
};

export default useIdentifyOrder;
