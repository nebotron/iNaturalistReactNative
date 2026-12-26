import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import {
  fetchUnviewedObservationUpdates,
  markObservationUpdatesViewed,
} from "api/observations";
import type { ApiObservationsUpdatesParams, ApiOpts } from "api/types";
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

const TAB_PARAMS: Record<"owner" | "following", ApiObservationsUpdatesParams> = {
  owner: { observations_by: "owner" },
  following: { observations_by: "following" },
};

const NOTIFICATIONS_COUNT_KEY = "notificationsCount";

// Enough to tell which unviewed updates the notifications list can show
const UNVIEWED_UPDATE_FIELDS = {
  resource_uuid: true,
  comment: { id: true },
  identification: { id: true },
};
// The most the endpoint returns at once
const UNVIEWED_UPDATES_PER_PAGE = 200;

// The observations with unviewed updates in each tab as of the last count, or
// null when there were more than one request returns
let unviewedForUserId: number | undefined;
let unviewedUuids: Partial<Record<string, Set<string> | null>> = {};

// Whether an observation could have updates the user hasn't viewed, so that
// marking it viewed changes the counts and lists. False only when both tabs
// were counted and neither has it.
export const mayHaveUnviewedUpdates = ( uuid: string, userId?: number ) => (
  userId === undefined
  || userId !== unviewedForUserId
  || Object.keys( TAB_PARAMS ).some( tab => {
    const uuids = unviewedUuids[tab];
    return !uuids || uuids.has( uuid );
  } )
);

// Counts only the unviewed updates the notifications list shows. An update
// whose comment or identification was deleted is left out of the list, so
// counting it gave a dot nothing could clear. Those are marked viewed on the
// server, unless the observation has an update the list does show: viewing
// that one clears them both.
const fetchUnviewedCount = async (
  params: ApiObservationsUpdatesParams,
  optsWithAuth: ApiOpts,
  userId?: number,
) => {
  const response = await fetchUnviewedObservationUpdates( {
    ...params,
    fields: UNVIEWED_UPDATE_FIELDS,
    per_page: UNVIEWED_UPDATES_PER_PAGE,
  }, optsWithAuth );
  if ( !response ) return 0;
  const updates = response.results || [];
  if ( userId !== unviewedForUserId ) {
    unviewedForUserId = userId;
    unviewedUuids = {};
  }
  unviewedUuids[String( params.observations_by )] = response.total_results > updates.length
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
    `${orphaned.length} unviewed ${params.observations_by} updates have no comment or `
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
// unviewed counts, so the green highlights and the red dots on the tab bar and
// tab headers clear together instead of the dots waiting on a refetch.
export const markObservationNotificationsViewedLocally = (
  queryClient: QueryClient,
  resourceUuid: string,
) => {
  const cleared: Record<string, Set<number>> = { owner: new Set( ), following: new Set( ) };
  queryClient.getQueriesData<InfiniteData<Notification[]>>(
    { queryKey: ["useInfiniteNotificationsScroll"] },
  ).forEach( ( [queryKey, data] ) => {
    const tab = JSON.parse( String( queryKey[1] ) ).observations_by;
    data?.pages.flat( ).forEach( n => {
      if ( n.resource_uuid === resourceUuid && !n.viewed ) cleared[tab]?.add( n.id );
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

  Object.entries( cleared ).forEach( ( [tab, ids] ) => {
    if ( ids.size === 0 ) return;
    const queryKey = [NOTIFICATIONS_COUNT_KEY, tab];
    // A count request already in flight started before this observation was
    // marked viewed, and would put the stale number back when it lands
    // (cancelling reverts it asynchronously, so write only after that)
    queryClient.cancelQueries( { queryKey } ).then( ( ) => {
      queryClient.setQueryData<number>(
        queryKey,
        count => ( typeof count === "number"
          ? Math.max( 0, count - ids.size )
          : count ),
      );
    } );
  } );
};

type Tab = "owner" | "following";

// What each tab's saved list covers, so the dot can show straight away after
// a restart when nothing new has come in since
const preloadStorage = new MMKV( { id: "notifications-preload" } );

const readPreloadedCounts = (
  currentUser: UserPojo | null,
): Partial<Record<Tab, number>> => {
  if ( !currentUser ) return {};
  let saved: { userId?: number; counts?: Partial<Record<Tab, number>> } = {};
  try {
    saved = JSON.parse( preloadStorage.getString( "counts" ) ?? "{}" );
  } catch {
    return {};
  }
  if ( saved.userId !== currentUser.id || !saved.counts ) return {};
  // Only where the list it covers is still on disk
  return Object.fromEntries( Object.entries( saved.counts ).filter( ( [tab] ) => (
    readPersistedQueryUpdatedAt(
      getNotificationsFullQueryKey( TAB_PARAMS[tab as Tab], currentUser ),
    ) !== undefined
  ) ) );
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
      ? prefetchImageData( thumbnails )
      : null,
    ...[...new Set( largePhotos )].map( url => Image.prefetch( url ) ),
  ] );
  return raceTimeout( downloads, MEDIA_PRELOAD_TIMEOUT );
};

// The tab bar icon, the Notifications screen and its tab headers each use this
// hook over the same two queries, so whichever of them sees a reason to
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
  // Load each tab's list, its observations and their photos before reporting
  // the tab as having unviewed notifications (ownerReady / followingReady), so
  // the dot never leads to a spinner. Only the tab bar icon asks for this.
  preload?: boolean;
}

const useUnviewedNotificationsCount = ( { preload = false }: Options = {} ) => {
  const currentUser = useCurrentUser( );
  const realm = useRealm( );
  const queryClient = useQueryClient( );
  const observationMarkedAsViewedAt = useStore( state => state.observationMarkedAsViewedAt );
  // The unviewed count each tab's cached list is known to cover. A count above
  // it means there are notifications the cache hasn't loaded yet.
  const [preloadedCounts, setPreloadedCounts] = useState<Partial<Record<Tab, number>>>(
    ( ) => ( preload
      ? readPreloadedCounts( currentUser )
      : {} ),
  );
  const restoredForUser = useRef( currentUser?.id );
  useEffect( ( ) => {
    // The user loads after the first render
    if ( !preload || restoredForUser.current === currentUser?.id ) return;
    restoredForUser.current = currentUser?.id;
    setPreloadedCounts( readPreloadedCounts( currentUser ) );
  }, [preload, currentUser] );
  useEffect( ( ) => {
    if ( !preload || !currentUser ) return;
    preloadStorage.set(
      "counts",
      JSON.stringify( { userId: currentUser.id, counts: preloadedCounts } ),
    );
  }, [preload, currentUser, preloadedCounts] );
  const preloading = useRef<Partial<Record<Tab, boolean>>>( {} );

  const preloadTab = useCallback( async ( tab: Tab, count: number ) => {
    preloading.current[tab] = true;
    try {
      const params = TAB_PARAMS[tab];
      const apiToken = await getJWT( );
      // getJWT returns null when the token can't be refreshed (e.g. in the
      // background). Fetching without it just 401s and caches an empty page.
      if ( !apiToken ) return;
      const data = await queryClient.fetchInfiniteQuery( {
        // realm is a stable context value, deliberately kept out of the key so
        // this matches the query key used in useInfiniteNotificationsScroll
        // eslint-disable-next-line @tanstack/query/exhaustive-deps
        queryKey: getNotificationsFullQueryKey( params, currentUser ),
        queryFn: ( { pageParam } ) => fetchNotificationsPage(
          params,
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
      preloading.current[tab] = false;
    }
    setPreloadedCounts( counts => ( { ...counts, [tab]: count } ) );
  }, [queryClient, realm, currentUser] );

  const { data: ownerUnviewedCount, refetch: refetchOwner } = useAuthenticatedQuery(
    [NOTIFICATIONS_COUNT_KEY, "owner"],
    ( optsWithAuth: ApiOpts ) => fetchUnviewedCount(
      TAB_PARAMS.owner,
      optsWithAuth,
      currentUser?.id,
    ),
    { enabled: !!currentUser, requireLoggedIn: true },
  );

  const { data: followingUnviewedCount, refetch: refetchFollowing } = useAuthenticatedQuery(
    [NOTIFICATIONS_COUNT_KEY, "following"],
    ( optsWithAuth: ApiOpts ) => fetchUnviewedCount(
      TAB_PARAMS.following,
      optsWithAuth,
      currentUser?.id,
    ),
    { enabled: !!currentUser, requireLoggedIn: true },
  );

  const refetch = useCallback( ( ) => {
    refetchOwner( );
    refetchFollowing( );
  }, [refetchOwner, refetchFollowing] );

  useEffect( ( ) => {
    if ( !currentUser ) return;
    const reason = `${currentUser.id}:${observationMarkedAsViewedAt?.getTime( )}`;
    const shared = refreshesOf( queryClient );
    if ( shared.reason === reason ) return;
    shared.reason = reason;
    refetch( );
  }, [observationMarkedAsViewedAt, currentUser, queryClient, refetch] );

  // No polling: the counts refresh when the app comes back to the foreground,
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
    if ( !preload ) return;
    ( [
      ["owner", ownerUnviewedCount],
      ["following", followingUnviewedCount],
    ] as [Tab, unknown][] ).forEach( ( [tab, count] ) => {
      const preloadedCount = preloadedCounts[tab];
      if (
        typeof count !== "number"
        || count === preloadedCount
        || preloading.current[tab]
      ) return;
      if ( count === 0 || ( preloadedCount !== undefined && count < preloadedCount ) ) {
        // Fewer unviewed than the cache already covers: viewing one doesn't
        // need anything new loaded
        setPreloadedCounts( counts => ( { ...counts, [tab]: count } ) );
      } else if ( preloadedCount === undefined || count > preloadedCount ) {
        preloadTab( tab, count );
      }
    } );
  }, [preload, ownerUnviewedCount, followingUnviewedCount, preloadedCounts, preloadTab] );

  const isReady = ( tab: Tab, count: unknown ) => {
    const preloadedCount = preloadedCounts[tab];
    return typeof count === "number" && preloadedCount !== undefined && count <= preloadedCount;
  };

  return {
    // undefined while the initial fetch is still in flight, so callers can
    // distinguish "not loaded yet" from "loaded, zero unviewed"
    ownerUnviewedCount: ownerUnviewedCount as number | undefined,
    followingUnviewedCount: followingUnviewedCount as number | undefined,
    ownerReady: isReady( "owner", ownerUnviewedCount ),
    followingReady: isReady( "following", followingUnviewedCount ),
    refetch,
  };
};

export default useUnviewedNotificationsCount;
