import { SPECIES_COUNTS_VERBOSE_SUMMARY_FIELDS } from "api/fields";
import { fetchSpeciesCounts } from "api/observations";
import type { ApiSpeciesCountVerboseSummary } from "api/types";
import { RealmContext } from "providers/contexts";
import { useEffect, useState } from "react";
import Taxon from "realmModels/Taxon";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import { useAuthenticatedQuery, useLocationPermission } from "sharedHooks";

import type { UserLocation } from "../../sharedHelpers/fetchCoarseUserLocation";
import fetchCoarseUserLocation from "../../sharedHelpers/fetchCoarseUserLocation";

const { useRealm } = RealmContext;

// Some of the following code might be repetitive with useTaxon
// since we're storing taxon data to realm in each case
const ONE_WEEK_MS = (
  1000 // ms / s
  * 60 // s / min
  * 60 // min / hr
  * 24 // hr / day
  * 7 // day / wk
);

const ONE_DAY_MS = ONE_WEEK_MS / 7;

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
    // Mapped and saved in one transaction: one per taxon was 837 commits in
    // 30 hours, the most of any Realm write (realm_write_summary, Nov 28-30)
    const taxaToSync = data.results.filter( ( { taxon } ) => {
      const taxonId = taxon?.id;
      // Can't be saved without its primary key, and would fail the batch
      if ( !taxonId ) return false;
      const localTaxon = realm.objectForPrimaryKey( "Taxon", taxonId );
      const missingName = localTaxon
        ? ( !localTaxon.preferred_common_name || !localTaxon.name )
        : false;
      const outOfDate = localTaxon
        ? ( localTaxon._synced_at && ( Date.now( ) - localTaxon._synced_at > ONE_WEEK_MS ) )
        : false;
      return (
        // Definitely sync if there's no local copy
        !localTaxon
          // Sync if the local copy hasn't been synced in a week
          || outOfDate
          // Sync if missing a common name or name
          || missingName
      );
    } );
    if ( taxaToSync.length === 0 ) return;
    safeRealmWrite( realm, ( ) => {
      taxaToSync.forEach( ( { taxon } ) => {
        realm.create(
          "Taxon",
          Taxon.forUpdate( Taxon.mapApiToRealm( taxon, realm ) ),
          "modified",
        );
      } );
    }, "saving taxon in useTaxonCommonNames" );
  }, [data, realm] );

  return null;
};

export default useTaxonCommonNames;
