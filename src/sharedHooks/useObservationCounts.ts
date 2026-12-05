import { RealmContext } from "providers/contexts";
import Observation, { UNSYNCED_FILTER } from "realmModels/Observation";
import useMemoWhileFocused from "sharedHooks/useMemoWhileFocused";

const { useQuery } = RealmContext;

// only re-evaluate unsync'd obs / missing basics when these change
const KEY_PATHS = [
  "_synced_at",
  "_updated_at",
  "observed_on_string",
  "time_observed_at",
  "latitude",
  "privateLatitude",
  "observationPhotos._synced_at",
  "observationSounds._synced_at",
  "observationFieldValues._synced_at",
  "projectObservations._synced_at",
];

interface ObservationCounts {
  numUnuploadedObservations: number;
  numObsMissingBasics: number;
  numObsMissingLocationOrDate: number;
  numUnuploadedObsNoTaxon: number;
}

const useObservationCounts = ( ): ObservationCounts => {
  const unsyncedObs = useQuery(
    {
      type: Observation,
      query: observations => observations.filtered( UNSYNCED_FILTER ),
      keyPaths: KEY_PATHS,
    },
    [],
  );

  // Walks every unsynced observation three times, so not for a screen nobody
  // is looking at
  return useMemoWhileFocused(
    ( ) => ( {
      numUnuploadedObservations: unsyncedObs.length,
      numObsMissingBasics: unsyncedObs
        .filter( obs => obs.missingBasics( ) ).length,
      numObsMissingLocationOrDate: unsyncedObs
        .filter( obs => obs.missingLocationOrDate( ) ).length,
      numUnuploadedObsNoTaxon: unsyncedObs
        .filter( obs => !obs.taxon ).length,
    } ),
    [unsyncedObs],
  );
};

export default useObservationCounts;
