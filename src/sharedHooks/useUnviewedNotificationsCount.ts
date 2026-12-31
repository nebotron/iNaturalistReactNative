import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import {
  fetchUnviewedObservationUpdates,
  markObservationUpdatesViewed,
} from "api/observations";
import type { ApiOpts } from "api/types";
import { getJWT } from "components/LoginSignUp/AuthenticationService";
import { prefetchImageData } from "components/SharedComponents/CachedImage";
import { RealmContext } from "providers/contexts";
import {
  useCallback, useEffect, useRef, useState,
} from "react";
import { AppState, Image } from "react-native";
import { MMKV } from "react-native-mmkv";
import Photo from "realmModels/Photo";
import type { UserPojo } from "realmModels/User";
import { log } from "sharedHelpers/logger";
import {
  PERSISTED_QUERY_META,
  PERSISTED_QUERY_TTL_MS,
  readPersistedQueryUpdatedAt,
} from "sharedHelpers/persistedQueries";
import { raceTimeout } from "sharedHelpers/withTimeout";
import useStore from "stores/useStore";

import useAuthenticatedQuery from "./useAuthenticatedQuery";
import useCurrentUser from "./useCurrentUser";
import type { Notification } from "./useInfiniteNotificationsScroll";
import {
  fetchNotificationsPage,
  getNextNotificationsPageParam,
  getNotificationsFullQueryKey,
  hasNotifierContent,
} from "./useInfiniteNotificationsScroll";

const { useRealm } = RealmContext;

const logger = log.extend( "useUnviewedNotificationsCount" );

const NOTIFICATIONS_COUNT_KEY = ["notificationsCount"];

// Enough to tell which unviewed updates the notifications list can show
const UNVIEWED_UPDATE_FIELDS = {
  resource_uuid: true,
  comment: { id: true },
  identification: { id: true },
};
// The most the endpoint returns at once
const UNVIEWED_UPDATES_PER_PAGE = 200;

// The observations with unviewed updates as of the last count: undefined before
// the first one, null when there were more than one request returns
let unviewedForUserId: number | undefined;
let unviewedUuids: Set<string> | null | undefined;

// Whether an observation could have updates the user hasn't viewed, so that
// marking it viewed changes the counts and lists. False only when they
// were all counted and it isn't among them.
export const mayHaveUnviewedUpdates = ( uuid: string, userId?: number ) => (
  userId === undefined
  || userId !== unviewedForUserId
  || !unviewedUuids
  || unviewedUuids.has( uuid )
);

// Counts only the unviewed updates the notifications list shows. An update
// whose comment or identification was deleted is left out of the list, so
// counting it gave a dot nothing could clear. Those are marked viewed on the
// server, unless the observation has an update the list does show: viewing
// that one clears them both.
const fetchUnviewedCount = async (
  optsWithAuth: ApiOpts,
  userId?: number,
) => {
  const response = await fetchUnviewedObservationUpdates( {
    fields: UNVIEWED_UPDATE_FIELDS,
    per_page: UNVIEWED_UPDATES_PER_PAGE,
  }, optsWithAuth );
  if ( !response ) return 0;
  const updates = response.results || [];
  unviewedForUserId = userId;
  unviewedUuids = response.total_results > updates.length
    ? null
    : new Set( updates.map( update => update.resource_uuid ) );
  const orphaned = updates.filter( update => !hasNotifierContent( update ) );
  if ( orphaned.length === 0 ) return response.total_results;

  const shownUuids = new Set(
    updates.filter( hasNotifierContent ).map( update => update.resource_uuid ),
  );
  const orphanedUuids = [...new Set( orphaned.map( update => update.resource_uuid ) )]
    .filter( uuid => !shownUuids.has( uuid ) );
  logger.info(
    `${orphaned.length} unviewed updates have no comment or `
    + `identification, marking ${orphanedUuids.length} observations viewed`,
  );
  orphanedUuids.forEach( uuid => {
    markObservationUpdatesViewed( { id: uuid }, optsWithAuth ).catch( ( ) => {
      // Still left out of the count, and tried again on the next fetch
    } );
  } );
  return Math.max( 0, response.total_results - orphaned.length );
};

// The server marks every update on an observation viewed at once. Mirror that
// in the cached notification lists and take the same updates off the cached
// unviewed count, so the green highlights and the red dots on the tab bar and
// tab header clear together instead of the dots waiting on a refetch.
export const markObservationNotificationsViewedLocally = (
  queryClient: QueryClient,
  resourceUuid: string,
) => {
  const cleared = new Set<number>( );
  queryClient.getQueriesData<InfiniteData<Notification[]>>(
    { queryKey: ["useInfiniteNotificationsScroll"] },
  ).forEach( ( [, data] ) => {
    data?.pages.flat( ).forEach( n => {
      if ( n.resource_uuid === resourceUuid && !n.viewed ) cleared.add( n.id );
    } );
  } );

  queryClient.setQueriesData<InfiniteData<Notification[]>>(
    { queryKey: ["useInfiniteNotificationsScroll"] },
    data => data && {
      ...data,
      pages: data.pages.map( page => page.map( n => (
        n.resource_uuid === resourceUuid
          ? { ...n, viewed: true }
          : n
      ) ) ),
    },
  );

  if ( cleared.size === 0 ) return;
  // A count request already in flight started before this observation was
  // marked viewed, and would put the stale number back when it lands
  // (cancelling reverts it asynchronously, so write only after that)
  queryClient.cancelQueries( { queryKey: NOTIFICATIONS_COUNT_KEY } ).then( ( ) => {
    queryClient.setQueryData<number>(
      NOTIFICATIONS_COUNT_KEY,
      count => ( typeof count === "number"
        ? Math.max( 0, count - cleared.size )
        : count ),
    );
  } );
};

// What the saved list covers, so the dot can show straight away after a
// restart when nothing new has come in since
const preloadStorage = new MMKV( { id: "notifications-preload" } );

const readPreloadedCount = ( currentUser: UserPojo | null ): number | undefined => {
  let saved: { userId?: number; count?: number } = {};
  try {
    saved = JSON.parse( preloadStorage.getString( "counts" ) ?? "{}" );
  } catch {
    // Same as nothing saved
  }
  const isCovered = !!currentUser
    && saved.userId === currentUser.id
    // Only where the list it covers is still on disk
    && readPersistedQueryUpdatedAt( getNotificationsFullQueryKey( currentUser ) ) !== undefined;
  return isCovered
    ? saved.count
    : undefined;
};
// The dot waits on the preload, so don't let a stalled image hold it back
const MEDIA_PRELOAD_TIMEOUT = 15000;

const prefetchNotificationMedia = ( notifications: Notification[] ) => {
  const thumbnails: string[] = [];
  const largePhotos: string[] = [];
  notifications.forEach( notification => {
    const url = notification.resource?.observation_photos?.[0]?.photo?.url;
    if ( !url ) return;
    thumbnails.push( url );
    // Only what the user is likely to open: ObsDetails draws the large size
    const largePhoto = Photo.displayLargePhoto( url );
    if ( !notification.viewed && largePhoto ) largePhotos.push( largePhoto );
  } );
  const downloads = Promise.allSettled( [
    thumbnails.length > 0
      ? prefetchImageData( thumbnails, "notifications" )
      : null,
    ...[...new Set( largePhotos )].map( url => Image.prefetch( url ) ),
  ] );
  return raceTimeout( downloads, MEDIA_PRELOAD_TIMEOUT );
};

// The tab bar icon, the Notifications screen and its tab header each use this
// hook over the same query, so whichever of them sees a reason to
// refresh first does it for all of them. What each query client last refreshed
// for, and when it last did on coming to the foreground.
const refreshes = new WeakMap<QueryClient, { reason?: string; foregroundAt?: number }>( );
const FOREGROUND_REFRESH_GAP_MS = 1000;
const refreshesOf = ( queryClient: QueryClient ) => {
  const existing = refreshes.get( queryClient );
  if ( existing ) return existing;
  const created = {};
  refreshes.set( queryClient, created );
  return created as { reason?: string; foregroundAt?: number };
};

interface Options {
  // Load the list, its observations and their photos before reporting unviewed
  // notifications as ready, so the dot never leads to a spinner. Only the tab
  // bar icon asks for this.
  preload?: boolean;
}

const useUnviewedNotificationsCount = ( { preload = false }: Options = {} ) => {
  const currentUser = useCurrentUser( );
  const realm = useRealm( );
  const queryClient = useQueryClient( );
  const observationMarkedAsViewedAt = useStore( state => state.observationMarkedAsViewedAt );
  // The unviewed count the cached list is known to cover. A count above it
  // means there are notifications the cache hasn't loaded yet.
  const [preloadedCount, setPreloadedCount] = useState<number | undefined>(
    ( ) => ( preload
      ? readPreloadedCount( currentUser )
      : undefined ),
  );
  const restoredForUser = useRef( currentUser?.id );
  useEffect( ( ) => {
    // The user loads after the first render
    if ( !preload || restoredForUser.current === currentUser?.id ) return;
    restoredForUser.current = currentUser?.id;
    setPreloadedCount( readPreloadedCount( currentUser ) );
  }, [preload, currentUser] );
  useEffect( ( ) => {
    if ( !preload || !currentUser ) return;
    preloadStorage.set(
      "counts",
      JSON.stringify( { userId: currentUser.id, count: preloadedCount } ),
    );
  }, [preload, currentUser, preloadedCount] );
  const preloading = useRef( false );

  const preloadList = useCallback( async ( count: number ) => {
    preloading.current = true;
    try {
      const apiToken = await getJWT( );
      // getJWT returns null when the token can't be refreshed (e.g. in the
      // background). Fetching without it just 401s and caches an empty page.
      if ( !apiToken ) return;
      const data = await queryClient.fetchInfiniteQuery( {
        // realm is a stable context value, deliberately kept out of the key so
        // this matches the query key used in useInfiniteNotificationsScroll
        // eslint-disable-next-line @tanstack/query/exhaustive-deps
        queryKey: getNotificationsFullQueryKey( currentUser ),
        queryFn: ( { pageParam } ) => fetchNotificationsPage(
          pageParam,
          { api_token: apiToken },
          realm,
          currentUser?.id,
        ),
        initialPageParam: undefined as Notification["nextCursor"],
        getNextPageParam: getNextNotificationsPageParam,
        // Saved to disk like the list's own fetches, so it's still there
        // after a restart
        meta: PERSISTED_QUERY_META,
        gcTime: PERSISTED_QUERY_TTL_MS,
      } );
      await prefetchNotificationMedia( data.pages[0] || [] );
    } catch {
      // Still show the dot: the user should hear about new notifications even
      // when the network won't let us load them ahead of time
    } finally {
      preloading.current = false;
    }
    setPreloadedCount( count );
  }, [queryClient, realm, currentUser] );

  const { data, refetch: refetchCount } = useAuthenticatedQuery(
    NOTIFICATIONS_COUNT_KEY,
    ( optsWithAuth: ApiOpts ) => fetchUnviewedCount( optsWithAuth, currentUser?.id ),
    { enabled: !!currentUser, requireLoggedIn: true },
  );
  const unviewedCount = data as number | undefined;

  const refetch = useCallback( ( ) => {
    refetchCount( );
  }, [refetchCount] );

  useEffect( ( ) => {
    if ( !currentUser ) return;
    const reason = `${currentUser.id}:${observationMarkedAsViewedAt?.getTime( )}`;
    const shared = refreshesOf( queryClient );
    if ( shared.reason === reason ) return;
    shared.reason = reason;
    refetch( );
  }, [observationMarkedAsViewedAt, currentUser, queryClient, refetch] );

  // No polling: the count refreshes when the app comes back to the foreground,
  // and callers refetch on focusing the Notifications tab.
  useEffect( ( ) => {
    const subscription = AppState.addEventListener( "change", state => {
      if ( state !== "active" || !currentUser ) return;
      const shared = refreshesOf( queryClient );
      const now = Date.now( );
      if ( now - ( shared.foregroundAt ?? 0 ) < FOREGROUND_REFRESH_GAP_MS ) return;
      shared.foregroundAt = now;
      refetch( );
    } );
    return ( ) => subscription.remove( );
  }, [currentUser, queryClient, refetch] );

  useEffect( ( ) => {
    if (
      !preload
      || typeof unviewedCount !== "number"
      || unviewedCount === preloadedCount
      || preloading.current
    ) return;
    if (
      unviewedCount === 0
      || ( preloadedCount !== undefined && unviewedCount < preloadedCount )
    ) {
      // Fewer unviewed than the cache already covers: viewing one doesn't
      // need anything new loaded
      setPreloadedCount( unviewedCount );
    } else {
      preloadList( unviewedCount );
    }
  }, [preload, unviewedCount, preloadedCount, preloadList] );

  return {
    // undefined while the initial fetch is still in flight
    unviewedCount,
    ready: typeof unviewedCount === "number"
      && preloadedCount !== undefined
      && unviewedCount <= preloadedCount,
    refetch,
  };
};

export default useUnviewedNotificationsCount;
