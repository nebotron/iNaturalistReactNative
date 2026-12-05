import { RealmContext } from "providers/contexts";
import Observation, { UNSYNCED_FILTER } from "realmModels/Observation";
import { recordMyObsWalk } from "sharedHelpers/myObsWalkStats";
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

  // One pass over every unsynced observation, and none while the screen is out
  // of sight. Three .filter passes, each materializing every observation and
  // missingBasics reading its photo list, were 9 of the 56 samples in the
  // heaviest JS stacks leaving Group Photos (perf_transition_js, Dec 2-5).
  return useMemoWhileFocused( ( ) => {
    const startedAt = Date.now( );
    const counts = {
      numUnuploadedObservations: 0,
      numObsMissingBasics: 0,
      numObsMissingLocationOrDate: 0,
      numUnuploadedObsNoTaxon: 0,
    };
    unsyncedObs.forEach( obs => {
      counts.numUnuploadedObservations += 1;
      if ( obs.missingBasics( ) ) counts.numObsMissingBasics += 1;
      if ( obs.missingLocationOrDate( ) ) counts.numObsMissingLocationOrDate += 1;
      if ( !obs.taxon ) counts.numUnuploadedObsNoTaxon += 1;
    } );
    recordMyObsWalk(
      "useObservationCounts",
      Date.now( ) - startedAt,
      counts.numUnuploadedObservations,
    );
    return counts;
  }, [unsyncedObs] );
};

export default useObservationCounts;
