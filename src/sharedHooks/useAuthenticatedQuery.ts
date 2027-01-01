import type {
  QueryKey,
  UseQueryOptions,
  UseQueryResult,
} from "@tanstack/react-query";
import { onlineManager, useQuery } from "@tanstack/react-query";
import { lastKnownLoggedIn } from "components/LoginSignUp/authCache";
import { getJWT, isLoggedIn } from "components/LoginSignUp/AuthenticationService";
import { useEffect, useState } from "react";
import {
  preferCachedResponse,
  RECENT_RESULTS_MS,
  requireNetworkResponse,
  shouldFetchLatest,
} from "sharedHelpers/httpCache";
import { log } from "sharedHelpers/logger";
import {
  createRequestTimeoutSignal, handleRetryDelay, reactQueryRetry,
} from "sharedHelpers/logging";

const LOGGED_IN_UNKNOWN = null;

export type AuthenticatedQueryOptions<TQueryFnData, TData = TQueryFnData> = Omit<
  UseQueryOptions<TQueryFnData, Error, TData>,
  "queryKey" | "queryFn"
> & {
  allowAnonymousJWT?: boolean;
  // Keep the query disabled until the user is actually signed in (a token
  // exists). Without this a query can fire with a null JWT — e.g. a stale
  // Realm currentUser but no stored credentials — and 401 on every poll.
  requireLoggedIn?: boolean;
  // False to go to the network first, as for a query whose results are
  // written somewhere a cached copy shouldn't be
  cacheFirst?: boolean;
}

const logger = log.extend( "useAuthenticatedQuery" );

// The cache key useAuthenticatedQuery actually uses. Exported so code that writes to the cache
// directly (e.g. queryClient.setQueryData) can match it
export const authenticatedQueryKey = (
  queryKey: QueryKey,
  { allowAnonymousJWT, userLoggedIn }: {
    allowAnonymousJWT?: boolean;
    userLoggedIn: boolean | null;
  },
): QueryKey => [...queryKey, allowAnonymousJWT, userLoggedIn];

export type QueryFunction<Response>
  = ( options: { api_token: string | null; signal: AbortSignal } ) => Promise<Response>;

type Retry = UseQueryOptions<unknown, Error>["retry"];

// A caller's retry rule can only rule retries out; reactQueryRetry still has
// the final say (e.g. no retrying a 404 or a 503)
const authenticatedRetry = (
  retry: Retry,
  queryKey: QueryKey,
): Retry => {
  if ( retry === false ) return false;
  return ( failureCount: number, error: Error ) => {
    let callerAllows = true;
    if ( typeof retry === "function" ) {
      callerAllows = retry( failureCount, error );
    } else if ( typeof retry === "number" ) {
      callerAllows = failureCount < retry;
    }
    return callerAllows && reactQueryRetry( failureCount, error, { queryKey } );
  };
};

// Whether the user is signed in, or null until the first check finishes. Starts
// from the last check's answer, so a component that mounts after it draws once,
// and again only if the answer has changed.
export const useUserLoggedIn = ( ): boolean | null => {
  const [userLoggedIn, setUserLoggedIn] = useState<boolean | null>( lastKnownLoggedIn );

  useEffect( ( ) => {
    const checkAuth = async ( ) => {
      try {
        const result = await isLoggedIn( );
        setUserLoggedIn( result );
      } catch ( error ) {
        console.warn( "Auth check failed:", error );
        setUserLoggedIn( false );
      }
    };

    checkAuth( );
  }, [] );

  return userLoggedIn;
};

// Turns one authenticated query into useQuery options, for useQuery or an
// entry in useQueries
export const authenticatedQueryOptions = <TQueryFnData, TData>(
  queryKey: QueryKey,
  queryFunction: QueryFunction<TQueryFnData>,
  queryOptions: AuthenticatedQueryOptions<TQueryFnData, TData>,
  userLoggedIn: boolean | null,
): UseQueryOptions<TQueryFnData, Error, TData> => {
  const {
    allowAnonymousJWT,
    enabled,
    retry,
    retryDelay,
    requireLoggedIn,
    cacheFirst = true,
    ...options
  } = queryOptions;

  return {
    // Results fetched in the last RECENT_RESULTS_MS aren't fetched again
    // when shown again
    ...( cacheFirst && { staleTime: RECENT_RESULTS_MS } ),
    ...options,
    // The results will probably be different depending on whether the user is
    // signed in or we wouldn't be using useAuthenticatedQuery in the first
    // place, so we need to redo this request if the auth state changed
    // cacheFirst only changes where the results come from, not what they are
    // eslint-disable-next-line @tanstack/query/exhaustive-deps
    queryKey: authenticatedQueryKey( queryKey, {
      allowAnonymousJWT,
      userLoggedIn,
    } ),
    queryFn: async ( { client, queryKey: key } ) => {
      const fetchResponse = async ( markSignal?: ( signal: AbortSignal ) => AbortSignal ) => {
        // Note, getJWT() takes care of fetching a new token if the existing
        // one is expired. We *could* store the token in state with useState if
        // fetching from RNSInfo becomes a performance issue
        const apiToken = await getJWT( allowAnonymousJWT );
        const { signal, clear } = createRequestTimeoutSignal( );
        markSignal?.( signal );
        try {
          const response = await queryFunction( { api_token: apiToken, signal } );
          return { response, fetchLatest: shouldFetchLatest( signal ) };
        } finally {
          clear( );
        }
      };
      // Results already shown stay while React Query fetches them again, as
      // when pulling to refresh, from the network
      const { response, fetchLatest } = await fetchResponse(
        cacheFirst && client.getQueryData( key ) === undefined
          ? preferCachedResponse
          : undefined,
      );
      if ( fetchLatest && onlineManager.isOnline( ) ) {
        fetchResponse( requireNetworkResponse )
          .then( latest => client.setQueryData( key, latest.response ) )
          .catch( error => {
            logger.warn( "Couldn't fetch the latest results, showing cached ones", error );
          } );
      }
      return response;
    },
    retry: authenticatedRetry( retry, queryKey ),
    retryDelay: retryDelay ?? handleRetryDelay,
    // Authenticated queries should not run until we know whether or not the
    // user is signed in; when requireLoggedIn is set, also wait until they are
    // actually signed in so we never call an authenticated endpoint with a
    // null token.
    enabled: userLoggedIn === LOGGED_IN_UNKNOWN || ( requireLoggedIn && !userLoggedIn )
      ? false
      : enabled,
  };
};

// Should work like React Query's useQuery except it calls the queryFunction
// with an object that includes the JWT.
//
// Results in the HTTP cache come from there, as they do when the network
// fails, and are shown at once. Unless they were fetched in the last
// RECENT_RESULTS_MS, the latest are fetched in the background and replace
// them when they arrive. A refetch (say pulling to refresh) of results
// already shown goes to the network.
// Overloads rather than a TData = TQueryFnData default, which leaves TData
// unresolved whenever a call already fails type checking
function useAuthenticatedQuery<TQueryFnData>(
  queryKey: QueryKey,
  queryFunction: QueryFunction<TQueryFnData>,
  queryOptions?: AuthenticatedQueryOptions<TQueryFnData>,
): UseQueryResult<TQueryFnData, Error>;
function useAuthenticatedQuery<TQueryFnData, TData>(
  queryKey: QueryKey,
  queryFunction: QueryFunction<TQueryFnData>,
  queryOptions: AuthenticatedQueryOptions<TQueryFnData, TData>
    & { select: ( data: TQueryFnData ) => TData },
): UseQueryResult<TData, Error>;
function useAuthenticatedQuery<TQueryFnData, TData>(
  queryKey: QueryKey,
  queryFunction: QueryFunction<TQueryFnData>,
  queryOptions: AuthenticatedQueryOptions<TQueryFnData, TData> = {},
): UseQueryResult<TData, Error> {
  const userLoggedIn = useUserLoggedIn( );
  return useQuery(
    authenticatedQueryOptions( queryKey, queryFunction, queryOptions, userLoggedIn ),
  );
}

export default useAuthenticatedQuery;
