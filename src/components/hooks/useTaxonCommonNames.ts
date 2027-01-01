import { SPECIES_COUNTS_VERBOSE_SUMMARY_FIELDS } from "api/fields";
import { fetchSpeciesCounts } from "api/observations";
import type { ApiSpeciesCountVerboseSummary } from "api/types";
import { RealmContext } from "providers/contexts";
import { useEffect, useState } from "react";
import Taxon from "realmModels/Taxon";
import { useAuthenticatedQuery, useLocationPermission } from "sharedHooks";

import type { UserLocation } from "../../sharedHelpers/fetchCoarseUserLocation";
import fetchCoarseUserLocation from "../../sharedHelpers/fetchCoarseUserLocation";

const { useRealm } = RealmContext;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// The species near a coarse location, rounded to about 10 km: the fix's
// accuracy and altitude differ every launch, and keying on them meant a new
// query, and a new 500-species request, each time
const roundCoordinate = ( coordinate: number ) => Math.round( coordinate * 10 ) / 10;

const useTaxonCommonNames = ( ) => {
  const { hasPermissions } = useLocationPermission( );
  // undefined until looked up; null when there's no location to be had
  const [userLocation, setUserLocation] = useState<UserLocation | null>( );

  const lat = userLocation
    ? roundCoordinate( userLocation.latitude )
    : undefined;
  const lng = userLocation
    ? roundCoordinate( userLocation.longitude )
    : undefined;
  const params = {
    per_page: 500,
    fields: SPECIES_COUNTS_VERBOSE_SUMMARY_FIELDS,
    ...( lat !== undefined && { lat, lng } ),
  };

  const realm = useRealm( );
  const { data } = useAuthenticatedQuery(
    ["fetchSpeciesCounts", lat ?? null, lng ?? null],
    optsWithAuth => fetchSpeciesCounts<ApiSpeciesCountVerboseSummary>(
      params,
      optsWithAuth,
    ),
    {
      // Without location permission, the species everywhere; with it, wait
      // for the location rather than fetch those first and the local ones a
      // moment later (both were requested at every launch, Nov 28-30)
      enabled: hasPermissions === false
        || ( hasPermissions === true && userLocation !== undefined ),
      // Taxa are synced again only after a week
      staleTime: ONE_DAY_MS,
    },
  );

  useEffect( ( ) => {
    const fetchLocation = async ( ) => {
      const location = await fetchCoarseUserLocation( );
      setUserLocation( location );
    };
    if ( hasPermissions ) {
      fetchLocation( );
    }
  }, [hasPermissions] );

  useEffect( ( ) => {
    if ( !data?.results ) return;
    // One transaction for all: one per taxon was 837 commits in 30 hours, the
    // most of any Realm write (realm_write_summary, Nov 28-30)
    Taxon.saveChanged(
      data.results.flatMap( ( { taxon } ) => (
        // Can't be saved without its primary key, and would fail the batch
        taxon?.id
          ? [taxon]
          : []
      ) ),
      realm,
      "saving taxon in useTaxonCommonNames",
    );
  }, [data, realm] );

  return null;
};

export default useTaxonCommonNames;
