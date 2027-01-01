import { useNetInfo } from "@react-native-community/netinfo";
import { searchTaxa } from "api/taxa";
import type { ApiTaxon } from "api/types";
import { getJWT } from "components/LoginSignUp/AuthenticationService";
import { RealmContext } from "providers/contexts";
import {
  useCallback, useEffect, useMemo, useState,
} from "react";
import type Realm from "realm";
import Taxon from "realmModels/Taxon";
import type { RealmTaxon } from "realmModels/types";
import {
  preferCachedResponse,
  requireNetworkResponse,
  shouldFetchLatest,
} from "sharedHelpers/httpCache";
import { createRequestTimeoutSignal } from "sharedHelpers/logging";
import validateRealmSearch from "sharedHelpers/validateRealmSearch";
import { useIconicTaxa } from "sharedHooks";
import useStore from "stores/useStore";

const { useRealm } = RealmContext;

const ONLINE_SEARCH_DEBOUNCE_MS = 250;

const normalize = ( name?: string | null ) => ( name || "" ).replace( /[^a-zA-Z0-9]/g, "" )
  .toLowerCase( );

// Normalized names of every cached taxon, so offline search scans plain
// strings instead of reading Realm properties for every taxon on each
// keystroke. In the same order as the collection. Taxon writes update only the
// taxa they touched: rebuilding it held up the app for 0.7 s with 14,460 taxa
// (cpu_profile, Dec 31), on the next keystroke after search results were saved.
let searchIndex: { id: number; name: string }[] | null = null;
let indexedRealm: Realm | null = null;
const toIndexEntry = ( taxon: RealmTaxon ) => ( {
  id: taxon.id,
  name: Taxon.compileSearchableName( taxon ).toLowerCase( ),
} );
const getSearchIndex = ( realm: Realm ) => {
  if ( indexedRealm !== realm ) {
    indexedRealm = realm;
    searchIndex = null;
    realm.objects<RealmTaxon>( "Taxon" ).addListener( ( taxa, changes ) => {
      if ( !searchIndex ) return;
      const { deletions, insertions, newModifications } = changes;
      // Deletions are rare. The count is off when the index was built after the
      // write this reports, and already has its insertions.
      if ( deletions.length > 0 || searchIndex.length + insertions.length !== taxa.length ) {
        searchIndex = null;
        return;
      }
      // Both are positions in the collection as it is now, lowest first
      insertions.forEach( i => searchIndex?.splice( i, 0, toIndexEntry( taxa[i] ) ) );
      newModifications.forEach( i => searchIndex?.splice( i, 1, toIndexEntry( taxa[i] ) ) );
    } );
  }
  if ( !searchIndex ) {
    searchIndex = Array.from( realm.objects<RealmTaxon>( "Taxon" ), toIndexEntry );
  }
  return searchIndex;
};

const useTaxonSearch = ( taxonQueryArg = "" ) => {
  const realm = useRealm( );
  const iconicTaxa = useIconicTaxa( { reload: false } );
  // Remove leading and trailing whitespace, no need to perform new queries or
  // potentially get different results b/c of meaningless whitespace
  const taxonQuery = taxonQueryArg.trim();
  const [localResult, setLocalResult] = useState<{
    query: string;
    taxa: RealmTaxon[];
  } | null>( null );
  // The last query whose online search finished, whatever its outcome
  const [remoteDoneQuery, setRemoteDoneQuery] = useState<string | null>( null );
  // Online results, keyed by the query they answer so stale ones are ignored,
  // with the ids of taxa whose matched name equals the query
  const [remoteResult, setRemoteResult] = useState<{
    query: string;
    taxa: RealmTaxon[];
    exactIds: Set<number>;
  } | null>( null );
  const { isConnected } = useNetInfo( );
  const recentTaxonIds = useStore( state => state.layout.recentTaxonIds );
  const addRecentTaxonId = useStore( state => state.layout.addRecentTaxonId );

  // Do the substring match in JS rather than via Realm's query language.
  // Realm's CONTAINS operator on this property was unreliable in
  // practice (results that plainly contained the substring, e.g.
  // "Brown-headed Cowbird" for a query of "brownheaded", did not come
  // back), so we fetch the cached taxa and match manually to guarantee
  // correct, hyphen/whitespace-agnostic substring matching offline.
  //
  // We normalize each taxon's name on the fly instead of reading the
  // stored _searchableName, because that field is null for taxa written
  // through the observation-save path (Observation.mapApiToRealm ->
  // Taxon.mapApiToRealm never calls compileSearchableName) and may be
  // stale on taxa cached before the current normalization. Recomputing
  // guarantees every cached taxon matches all hyphen/space variants.
  const safeRealmSearch = useCallback( async ( searchString: string ) => {
    try {
      const { cleanedQuery } = validateRealmSearch( searchString );
      const lowerQuery = cleanedQuery.toLowerCase();
      const exact: number[] = [];
      const partial: number[] = [];
      // Keep scanning past the partial-match cap so an exact match (e.g. a
      // bird code) cached late in the collection is never missed.
      getSearchIndex( realm ).forEach( ( { id, name } ) => {
        if ( name.includes( lowerQuery ) ) {
          if ( name.split( ";" ).includes( lowerQuery ) ) {
            exact.push( id );
          } else if ( partial.length < 50 ) {
            partial.push( id );
          }
        }
      } );
      return [...exact, ...partial]
        .map( id => realm.objectForPrimaryKey<RealmTaxon>( "Taxon", id ) )
        .filter( ( taxon ): taxon is RealmTaxon => !!taxon?.isValid( ) );
    } catch ( error ) {
      throw new Error( `Search failed: ${error.message}` );
    }
  }, [realm] );

  // When online, fetch taxa matching the query from the API and save them to
  // Realm, so they show up now and in future offline searches. Local results
  // are shown until the online results arrive. A query searched before is
  // answered from the HTTP cache first, then replaced by the latest results
  // unless it was searched in the last RECENT_RESULTS_MS.
  useEffect( ( ) => {
    if ( taxonQuery.length === 0 || !isConnected ) return ( ) => undefined;
    let isSubscribed = true;
    const fetchRemoteTaxa = async ( fromCacheIfAny: boolean ) => {
      const apiToken = await getJWT( );
      const { signal, clear } = createRequestTimeoutSignal( );
      if ( fromCacheIfAny ) {
        preferCachedResponse( signal );
      } else {
        requireNetworkResponse( signal );
      }
      try {
        const remoteTaxa: ApiTaxon[] | null = await searchTaxa(
          { q: taxonQuery },
          { api_token: apiToken, signal },
        );
        return { remoteTaxa, fetchLatest: shouldFetchLatest( signal ) };
      } finally {
        clear( );
      }
    };
    const showRemoteTaxa = ( remoteTaxa: ApiTaxon[] | null ) => {
      if ( !isSubscribed || !remoteTaxa || remoteTaxa.length === 0 ) return;
      // The API knows official bird codes, which can differ from the one
      // derived from the common name (e.g. "CANG" for Canada Goose)
      const exactIds = new Set<number>( remoteTaxa
        .filter( ( remoteTaxon: ApiTaxon ) => normalize( remoteTaxon.matched_term )
          === normalize( taxonQuery ) )
        .map( ( remoteTaxon: ApiTaxon ) => remoteTaxon.id ) );
      Taxon.saveChanged( remoteTaxa, realm, "updating local species db from search" );
      const taxa = remoteTaxa
        .map( ( { id } ) => realm.objectForPrimaryKey<RealmTaxon>( "Taxon", Number( id ) ) )
        .filter( ( taxon ): taxon is RealmTaxon => !!taxon );
      setRemoteResult( { query: taxonQuery, taxa, exactIds } );
    };
    const timer = setTimeout( async ( ) => {
      let fetchLatest = false;
      try {
        const cached = await fetchRemoteTaxa( true );
        ( { fetchLatest } = cached );
        showRemoteTaxa( cached.remoteTaxa );
      } catch ( error ) {
        console.error( "Online taxon search failed:", error );
      } finally {
        if ( isSubscribed ) setRemoteDoneQuery( taxonQuery );
      }
      if ( !fetchLatest || !isSubscribed ) return;
      try {
        const latest = await fetchRemoteTaxa( false );
        showRemoteTaxa( latest.remoteTaxa );
      } catch ( error ) {
        console.warn( "Couldn't fetch the latest taxon search results:", error );
      }
    }, ONLINE_SEARCH_DEBOUNCE_MS );
    return ( ) => {
      isSubscribed = false;
      clearTimeout( timer );
    };
  }, [taxonQuery, isConnected, realm] );

  useEffect( ( ) => {
    let isSubscribed = true;
    const searchLocalTaxa = async ( ) => {
      if ( taxonQuery.length === 0 ) {
        if ( isSubscribed ) setLocalResult( null );
        return;
      }

      try {
        const results = await safeRealmSearch( taxonQuery );
        if ( isSubscribed ) setLocalResult( { query: taxonQuery, taxa: results } );
      } catch ( error ) {
        console.error( "Local search failed:", error );
        if ( isSubscribed ) setLocalResult( { query: taxonQuery, taxa: [] } );
      }
    };

    searchLocalTaxa( );

    return ( ) => {
      isSubscribed = false;
    };
  }, [
    realm,
    safeRealmSearch,
    taxonQuery,
  ] );

  const searchResult = useMemo( () => {
    // Show recently selected taxa, then iconic taxa, by default (empty query)
    if ( taxonQuery.length === 0 ) {
      const recentTaxa = recentTaxonIds
        .map( id => realm.objectForPrimaryKey<RealmTaxon>( "Taxon", id ) )
        .filter( ( taxon ): taxon is RealmTaxon => !!taxon?.isValid( ) );
      const recentIds = new Set( recentTaxa.map( taxon => taxon.id ) );
      return {
        taxa: [
          ...recentTaxa,
          ...Array.from( iconicTaxa ).filter( taxon => !recentIds.has( taxon.id ) ),
        ],
        refetch: () => undefined,
        isLoading: false,
      };
    }

    const localTaxa = localResult?.query === taxonQuery
      ? localResult.taxa
      : null;
    // Show local results until online results arrive, then replace them
    const unorderedTaxa = remoteResult?.query === taxonQuery
      ? remoteResult.taxa
      : localTaxa || [];
    // Exact matches come first: an official 4-letter bird code, then the
    // API's exact match, then a scientific or common name equal to the query.
    // Local code matches are included even when the API ranks them lower or
    // omits them.
    const cleanedQuery = normalize( taxonQuery );
    const rank = ( taxon: RealmTaxon ) => {
      if ( Array.from( taxon.birdCodes || [] ).map( normalize ).includes( cleanedQuery ) ) {
        return 3;
      }
      if ( remoteResult?.query === taxonQuery && remoteResult.exactIds.has( taxon.id ) ) return 2;
      return Taxon.compileSearchableName( taxon ).toLowerCase( ).split( ";" )
        .includes( cleanedQuery )
        ? 1
        : 0;
    };
    const byId = new Map( ( localTaxa || [] )
      .filter( taxon => rank( taxon ) === 3 )
      .concat( unorderedTaxa )
      .map( taxon => [taxon.id, taxon] ) );
    const taxa = [...byId.values( )].sort( ( a, b ) => rank( b ) - rank( a ) );
    if ( taxa.length > 0 ) {
      return {
        taxa,
        refetch: () => undefined,
        isLoading: false,
      };
    }

    // No results yet: keep loading until both searches have finished
    return {
      taxa: [],
      refetch: () => undefined,
      isLoading: !localTaxa || ( !!isConnected && remoteDoneQuery !== taxonQuery ),
    };
  }, [
    taxonQuery,
    localResult,
    remoteResult,
    iconicTaxa,
    isConnected,
    remoteDoneQuery,
    recentTaxonIds,
    realm,
  ] );

  const addRecentTaxon = useCallback(
    ( taxon: { id: number } ) => addRecentTaxonId( taxon.id ),
    [addRecentTaxonId],
  );

  return { ...searchResult, addRecentTaxon };
};

export default useTaxonSearch;
