import { exists as fileExists } from "@dr.pogodin/react-native-fs";
import { RealmContext } from "providers/contexts";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type Realm from "realm";
import type { RealmTaxon } from "realmModels/types";
import { log } from "sharedHelpers/logger";
import { predictImage } from "sharedHelpers/mlModel";
import {
  getCachedSuggestions,
  offlineSuggestionsCacheKey,
  setCachedSuggestions,
} from "sharedHelpers/suggestionsCache";
import type { Prediction } from "vision-camera-plugin-inatvision";

import type { UseSuggestionsOfflineSuggestion } from "./types";

const logger = log.extend( "useOfflineSuggestions" );

const { useRealm } = RealmContext;

interface OfflineRequestOptions {
  latitude?: number;
  longitude?: number;
  photoUri: string;
  realm: Realm;
}

export interface OfflineSuggestionsResponse {
  results: UseSuggestionsOfflineSuggestion[];
  commonAncestor?: UseSuggestionsOfflineSuggestion;
}

// What kind of photo the model couldn't read, without naming the photo itself
const describePhoto = async ( photoUri: string ) => {
  if ( photoUri.startsWith( "http" ) ) return "remote photo";
  const path = decodeURI( photoUri.replace( /^file:\/\//, "" ) );
  const folder = path.split( "/" ).at( -2 );
  const exists = await fileExists( path );
  return `local photo in ${folder}, ${exists
    ? "file exists"
    : "file missing"}`;
};

export const predictOffline = async ( {
  latitude, longitude, photoUri, realm,
}: OfflineRequestOptions ): Promise<OfflineSuggestionsResponse | null> => {
  let rawPredictions = [];
  let commonAncestor;
  try {
    const location = ( typeof latitude === "number" && typeof longitude === "number" )
      ? { latitude, longitude }
      : undefined;
    const result = await predictImage( photoUri, location );
    if ( !result ) {
      return null;
    }
    rawPredictions = result.predictions;
    // Destructuring here leads to different errors from the linter.
    // eslint-disable-next-line prefer-destructuring
    commonAncestor = result.commonAncestor;
  } catch ( predictImageError ) {
    const photo = await describePhoto( photoUri ).catch( ( ) => "unknown photo" );
    logger.error( `Error predicting image offline (${photo})`, predictImageError );
    throw predictImageError;
  }
  // similar to what we're doing in the AICamera to get iconic taxon name,
  // but we're offline so we only need the local list from realm
  // and don't need to fetch taxon from the API
  const iconicTaxa = realm.objects<RealmTaxon>( "Taxon" ).filtered( "isIconic = true" );
  const iconicTaxaLookup = Object.fromEntries(
    iconicTaxa.map( t => [t.id, t.name] ),
  );

  // This function handles either regular or common ancestor predictions as input objects.
  const formatPrediction = ( prediction: Prediction ): UseSuggestionsOfflineSuggestion => {
    // The "lowest" ancestor_id that matches an iconic taxon
    // is the iconic taxon of this prediction.
    const iconicTaxonId = [...prediction.ancestor_ids]
    // Need to reverse so we find the most specific iconic taxon first as an ancestor_ids is
    // a list of ancestor ids from tip to root of taxonomy
    // e.g. Aves is included in Animalia
      .reverse()
      .find( id => id in iconicTaxaLookup );
    const id = prediction.taxon_id;

    return {
      combined_score: prediction.combined_score,
      taxon: {
        id,
        name: prediction.name,
        rank_level: prediction.rank_level,
        iconic_taxon_name: iconicTaxonId !== undefined
          ? iconicTaxaLookup[iconicTaxonId]
          : undefined,
        ancestor_ids: prediction.ancestor_ids,
      },
    };
  };

  const formattedPredictions = rawPredictions
    .map( prediction => formatPrediction( prediction ) );

  const commonAncestorSuggestion = commonAncestor
    ? formatPrediction( commonAncestor )
    : undefined;

  const returnValue = {
    results: formattedPredictions,
    commonAncestor: commonAncestorSuggestion,
  };

  return returnValue;
};

const NO_SUGGESTIONS: OfflineSuggestionsResponse = { results: [], commonAncestor: undefined };

const useOfflineSuggestions = (
  photoUri: string,
  options: {
    onFetchError: ( _p: { isOnline: boolean } ) => void;
    onFetched: ( _p: { isOnline: boolean } ) => void;
    latitude?: number;
    longitude?: number;
    tryOfflineSuggestions: boolean;
  },
): {
  offlineSuggestions: {
    results: UseSuggestionsOfflineSuggestion[];
    commonAncestor?: UseSuggestionsOfflineSuggestion;
  };
  refetchOfflineSuggestions: () => void;
} => {
  const realm = useRealm( );
  const [offlineSuggestions, setOfflineSuggestions]
    = useState<OfflineSuggestionsResponse>( NO_SUGGESTIONS );

  const {
    onFetchError, onFetched, latitude, longitude, tryOfflineSuggestions,
  } = options;

  const cacheKey = photoUri
    ? offlineSuggestionsCacheKey( photoUri, latitude, longitude )
    : null;
  // A prediction can finish after another photo was picked (a remote photo is
  // downloaded first), and its result isn't for the photo on screen
  const currentCacheKeyRef = useRef( cacheKey );
  useEffect( ( ) => {
    currentCacheKeyRef.current = cacheKey;
  }, [cacheKey] );

  const fetchOfflineSuggestions = useCallback( async () => {
    if ( !cacheKey ) return;
    // Running the on-device model is expensive, so avoid re-running it for a
    // photo (+ location) we've already scanned, even across app restarts.
    const cachedSuggestions = getCachedSuggestions<OfflineSuggestionsResponse>( cacheKey );
    if ( cachedSuggestions ) {
      setOfflineSuggestions( cachedSuggestions );
      onFetched( { isOnline: false } );
      return;
    }
    try {
      const suggestions = await predictOffline( {
        latitude,
        longitude,
        photoUri,
        realm,
      } );
      if ( !suggestions ) {
        return;
      }
      setCachedSuggestions( cacheKey, suggestions );
      if ( currentCacheKeyRef.current !== cacheKey ) return;
      setOfflineSuggestions( suggestions );
      onFetched( { isOnline: false } );
    } catch {
      // predictOffline logs a failed prediction. The screen still has the online
      // suggestions, so a failure here only leaves this photo without offline
      // ones; throwing it while rendering took the whole app down.
      if ( currentCacheKeyRef.current !== cacheKey ) return;
      setOfflineSuggestions( NO_SUGGESTIONS );
      onFetchError( { isOnline: false } );
    }
  }, [cacheKey, latitude, longitude, onFetchError, onFetched, photoUri, realm] );

  useEffect( ( ) => {
    if ( tryOfflineSuggestions ) {
      fetchOfflineSuggestions();
    }
  }, [fetchOfflineSuggestions, tryOfflineSuggestions] );

  return {
    offlineSuggestions,
    refetchOfflineSuggestions: fetchOfflineSuggestions,
  };
};

export default useOfflineSuggestions;
