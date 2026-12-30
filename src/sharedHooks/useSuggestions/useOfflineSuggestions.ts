import { RealmContext } from "providers/contexts";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  getCachedSuggestions,
  offlineSuggestionsCacheKey,
  setCachedSuggestions,
} from "sharedHelpers/suggestionsCache";

import type { OfflineSuggestionsResponse } from "./predictOffline";
import { predictOffline } from "./predictOffline";
import type { UseSuggestionsOfflineSuggestion } from "./types";

const { useRealm } = RealmContext;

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
