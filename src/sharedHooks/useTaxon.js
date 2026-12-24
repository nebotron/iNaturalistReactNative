// @flow

import { LIMITED_TAXON_FIELDS } from "api/fields";
import { fetchTaxon } from "api/taxa";
import i18n from "i18next";
import { RealmContext } from "providers/contexts";
import { useEffect } from "react";
import Taxon from "realmModels/Taxon";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import {
  useAuthenticatedQuery,
  useCurrentUser,
} from "sharedHooks";

const { useRealm } = RealmContext;

const ONE_WEEK_MS = (
  1000 // ms / s
  * 60 // s / min
  * 60 // min / hr
  * 24 // hr / day
  * 7 // day / wk
);

// When the response saved for each taxon id was fetched (dataUpdatedAt)
const savedResponses = new Map( );

const useTaxon = ( taxon: Object, fetchRemote = true, retryQuery = true ): Object => {
  const realm = useRealm( );
  // taxon id is returned as a string, not a number, from CV model
  const taxonId = Number( taxon?.id );

  const localTaxon = taxonId && realm.objectForPrimaryKey( "Taxon", taxonId );
  const hasLocalTaxon = !!localTaxon;

  const canFetchTaxon = !!taxonId;
  // _synced_at can't tell us this: saves without taxon photos reset it too
  const outOfDate = localTaxon
    ? (
      !localTaxon._taxon_photos_synced_at
      || ( Date.now( ) - localTaxon._taxon_photos_synced_at > ONE_WEEK_MS )
    )
    : false;
  const missingRequiredAttributes = localTaxon
    ? (
      !localTaxon.preferred_common_name
      || !localTaxon.default_photo?.url
    )
    : false;
  const localTaxonNeedsSync = (
    // Definitely sync if there's no local copy
    !localTaxon
    // Sync if the taxon photos were never fetched or not in the last week
    || outOfDate
    // Sync if missing a common name or photo, e.g. from being saved in Realm while offline
    || missingRequiredAttributes
  );
  const enabled = !!( canFetchTaxon && fetchRemote && localTaxonNeedsSync );

  const currentUser = useCurrentUser();
  // Use locale in case there is no user session
  const locale = i18n?.language ?? "en";

  const params = {
    fields: LIMITED_TAXON_FIELDS,
    ...( !currentUser && { locale } ),
  };

  const {
    data: remoteTaxon,
    dataUpdatedAt,
    error,
    isLoading,
    refetch,
  } = useAuthenticatedQuery(
    ["fetchTaxon", taxonId],
    optsWithAuth => fetchTaxon( taxonId, params, optsWithAuth ),
    {
      enabled,
      retry: retryQuery,
    },
  );

  const mappedRemoteTaxon = remoteTaxon
    ? Taxon.mapApiToRealm( remoteTaxon, realm )
    : null;

  // Each response once, whichever instance gets it: a taxon with no common
  // name or photo still needs a sync once saved, so every component mounting
  // with the cached response saved it again (381 commits, 13.7 s of JS, up to
  // 90 in 87 s, Dec 3-6). A missing local copy is always saved.
  useEffect( ( ) => {
    if ( !localTaxonNeedsSync || !mappedRemoteTaxon ) return;
    if ( hasLocalTaxon && savedResponses.get( taxonId ) === dataUpdatedAt ) return;
    savedResponses.set( taxonId, dataUpdatedAt );
    safeRealmWrite( realm, ( ) => {
      realm.create(
        "Taxon",
        Taxon.forUpdate( mappedRemoteTaxon ),
        "modified",
      );
    }, "saving remote taxon in useTaxon" );
  }, [localTaxonNeedsSync, hasLocalTaxon, mappedRemoteTaxon, dataUpdatedAt, taxonId, realm] );

  // Local is best, local-ish version of remote will be available sooner, use
  // whatever was passed in as a last resort. A local copy without a name is a
  // stub (e.g. an identification's taxon synced with only id and is_active),
  // so it would render blank.
  return {
    error,
    refetch,
    taxon: ( localTaxon?.name && localTaxon ) || mappedRemoteTaxon || taxon,
    // Apparently useQuery isLoading is true if the query is disabled
    isLoading: enabled && isLoading,
  };
};

export default useTaxon;
