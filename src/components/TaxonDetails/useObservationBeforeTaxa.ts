import Observation from "realmModels/Observation";
import { useLocalObservation, useRemoteObservation } from "sharedHooks";
import useStore from "stores/useStore";

interface StackRoute {
  name: string;
  params?: object;
}

// Screens that can make up a chain of taxon browsing (suggestions, taxon
// search, drilling into the taxonomy, and comparing taxa) pushed from the screen where the
// identification actually started, e.g. ObsEdit
const isTaxonChainScreen = ( name: string ): boolean => name === "Suggestions"
  || name === "TaxonDetails"
  || name === "CompareTaxa"
  || name.includes( "TaxonSearch" );

// The screen a chain of taxon browsing started from, and the observation it's about, if any.
//
// Walks back past this chain of suggestions/taxon search/taxonomy screens to
// find what preceded it. Checking whether "ObsEdit" or "ObsDetails" appears
// *anywhere* in the tab's history is unreliable: an unrelated visit to
// either earlier in the session (e.g. from a deep link or notification that
// pushed a screen without resetting the stack) can linger further back in
// the same stack and get mistaken for this chain having come from there,
// which then pops the bulk ID flow into that stale screen instead of
// advancing to the next observation.
const useObservationBeforeTaxa = ( routes: StackRoute[] ) => {
  const currentEditingObservation = useStore( state => state.currentObservation );
  const startRoute = routes.findLast( ( { name } ) => !isTaxonChainScreen( name ) );
  // previous ObsDetails observation uuid
  const obsUuid = startRoute?.name === "ObsDetails"
    ? ( startRoute.params as { uuid?: string } | undefined )?.uuid
    : null;
  const { localObservation } = useLocalObservation( obsUuid );
  const { remoteObservation } = useRemoteObservation(
    obsUuid,
    !localObservation && !currentEditingObservation,
  );
  let observation = currentEditingObservation;
  if ( localObservation ) {
    observation = localObservation;
  } else if ( remoteObservation ) {
    observation = Observation.mapApiToRealm( remoteObservation );
  }

  return { observation, obsUuid, startRoute };
};

export default useObservationBeforeTaxa;
