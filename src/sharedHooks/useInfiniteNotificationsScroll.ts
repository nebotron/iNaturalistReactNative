import { fetchObservationUpdates, fetchRemoteObservations } from "api/observations";
import type {
  ApiNotification,
  ApiObservation,
  ApiObservationsUpdatesParams,
  ApiOpts,
} from "api/types";
import chunk from "lodash/chunk";
import flatten from "lodash/flatten";
import merge from "lodash/merge";
import uniq from "lodash/uniq";
import uniqBy from "lodash/uniqBy";
import { RealmContext } from "providers/contexts";
import { useEffect, useMemo, useState } from "react";
import type Realm from "realm";
import Observation from "realmModels/Observation";
import type { UserPojo } from "realmModels/User";
import { useAuthenticatedInfiniteQuery, useCurrentUser } from "sharedHooks";
import { persistedQueryUserKey } from "sharedHooks/useAuthenticatedInfiniteQuery";

const { useRealm } = RealmContext;

const LOADING_TIMEOUT = 5000;

// Where the next page of the list starts
interface NotificationsCursor {
  stage: "unviewed" | "viewed";
  page: number;
}

const FIRST_CURSOR: NotificationsCursor = { stage: "unviewed", page: 1 };

const UPDATES_PER_PAGE = 30;

// Enough to fill the screen. A page with fewer keeps loading, so a couple of
// unviewed notifications don't make a page of their own.
const MIN_PAGE_LENGTH = 15;

// Extends API response with data we need in this app
export interface Notification extends ApiNotification {
  resource?: ApiObservation;
  viewerOwnsResource?: boolean;
  // Only on the last of a page, when there are more to load
  nextCursor?: NotificationsCursor;
}

interface InfiniteNotificationsScrollResponse {
  fetchNextPage: ( ) => void;
  isError?: boolean;
  isFetching?: boolean;
  isFetchingNextPage?: boolean;
  isInitialLoading?: boolean;
  showStillLoadingMessage: boolean;
  notifications: Notification[];
  refetch: ( ) => void;
}

const UPDATE_FIELDS = {
  comment_id: true,
  comment: {
    user: {
      login: true,
    },
  },
  created_at: true,
  id: true,
  identification_id: true,
  identification: {
    user: {
      login: true,
    },
  },
  notifier_type: true,
  resource_uuid: true,
  viewed: true,
};

const BASE_PARAMS: ApiObservationsUpdatesParams = {
  // observations_by: "owner",
  fields: UPDATE_FIELDS,
  per_page: UPDATES_PER_PAGE,
  ttl: -1,
  page: 1,
};

// Everything ObsDetails shows, so tapping a notification opens it with its
// activity already there instead of waiting on another request. Login is added
// because the list fields only ask for user.id.
const NOTIFICATION_OBSERVATION_FIELDS = merge(
  {},
  Observation.ADVANCED_MODE_LIST_FIELDS,
  Observation.FIELDS,
  { user: { login: true } },
);

async function fetchObsByUUIDs(
  uuids: string[],
  authOptions: ApiOpts,
  realm: Realm,
  options: {
    save?: boolean;
  } = {},
) {
  // TODO convert api/observations to TS
  const responses: ( ApiObservation[] | null )[] = await Promise.all(
    chunk( uuids, UPDATES_PER_PAGE ).map( someUuids => fetchRemoteObservations(
      someUuids,
      { fields: NOTIFICATION_OBSERVATION_FIELDS },
      authOptions,
    ) ),
  );
  const observations = responses.flatMap( response => response ?? [] );
  if ( options.save && observations.length > 0 ) {
    Observation.upsertRemoteObservations( observations, realm );
  }
  return observations;
}

// Shared with useUnviewedNotificationsCount, which prefetches this same
// query in the background when it sees the unviewed count go up.
const getNotificationsQueryKey = (
  notificationParams: ApiObservationsUpdatesParams,
): string[] => ["useInfiniteNotificationsScroll", JSON.stringify( notificationParams )];

// The key the query is actually cached (and saved to disk) under
export const getNotificationsFullQueryKey = (
  notificationParams: ApiObservationsUpdatesParams,
  currentUser: UserPojo | null,
) => [
  ...getNotificationsQueryKey( notificationParams ),
  undefined,
  persistedQueryUserKey( currentUser ),
];

// Sometimes updates linger after notifiers that generated them have been
// deleted, and there's nothing to show for them
export const hasNotifierContent = ( update: ApiNotification ) => (
  !!update.comment || !!update.identification
);

export const getNextNotificationsPageParam = (
  lastPage: Notification[],
) => lastPage[lastPage.length - 1]?.nextCursor;

// Every unviewed notification loads before any viewed one, however old it is.
// The API can't return only viewed updates, so the second stage asks for all
// of them and leaves out the unviewed ones, which are already loaded.
export async function fetchNotificationsPage(
  notificationParams: ApiObservationsUpdatesParams,
  // A list saved by an earlier version can still have a number here
  pageParam: NotificationsCursor | number | null | undefined,
  optsWithAuth: ApiOpts,
  realm: Realm,
  currentUserId?: number,
): Promise<Notification[]> {
  let cursor: NotificationsCursor | undefined = pageParam && typeof pageParam === "object"
    ? pageParam
    : FIRST_CURSOR;
  const notifications: Notification[] = [];

  while ( cursor && notifications.length < MIN_PAGE_LENGTH ) {
    const { stage, page }: NotificationsCursor = cursor;
    // Which request comes next depends on what this one returns
    // eslint-disable-next-line no-await-in-loop
    const updates: null | ApiNotification[] = await fetchObservationUpdates( {
      ...BASE_PARAMS,
      ...notificationParams,
      ...( stage === "unviewed" && { viewed: false } ),
      page,
    }, optsWithAuth );
    // Skipped for want of a token
    if ( !updates ) break;

    notifications.push( ...updates.filter( update => (
      hasNotifierContent( update ) && ( stage === "unviewed" || update.viewed )
    ) ) );

    if ( updates.length >= UPDATES_PER_PAGE ) {
      cursor = { stage, page: page + 1 };
    } else if ( stage === "unviewed" ) {
      cursor = { stage: "viewed", page: 1 };
    } else {
      cursor = undefined;
    }
  }

  if ( notifications.length === 0 ) return notifications;

  const observations = await fetchObsByUUIDs(
    uniq( notifications.map( notification => notification.resource_uuid ) ),
    optsWithAuth,
    realm,
    { save: notificationParams.observations_by === "owner" },
  );
  if ( observations.length > 0 ) {
    notifications.forEach( notification => {
      const resource = observations.find( o => o.uuid === notification.resource_uuid );
      notification.resource = resource;
      notification.viewerOwnsResource = resource?.user?.id === currentUserId;
    } );
  }
  notifications[notifications.length - 1].nextCursor = cursor;

  return notifications;
}

const useInfiniteNotificationsScroll = (
  notificationParams: ApiObservationsUpdatesParams = {},
): InfiniteNotificationsScrollResponse => {
  const currentUser = useCurrentUser( );
  const realm = useRealm( );
  const [showStillLoadingMessage, setShowStillLoadingMessage] = useState( false );

  const queryKey = useMemo(
    () => getNotificationsQueryKey( notificationParams ),
    [notificationParams],
  );

  const {
    data,
    isFetching,
    isFetchingNextPage,
    isInitialLoading,
    isError,
    refetch,
    fetchNextPage,
  } = useAuthenticatedInfiniteQuery(
    queryKey,
    (
      { pageParam }: { pageParam?: NotificationsCursor },
      optsWithAuth: ApiOpts,
    ) => fetchNotificationsPage(
      notificationParams,
      pageParam,
      optsWithAuth,
      realm,
      currentUser?.id,
    ),
    {
      getNextPageParam: getNextNotificationsPageParam,
      enabled: !!( currentUser ),
      // Saved to disk, so the list opens straight away after a restart
      persist: true,
      // Still checked for new notifications on every mount, from the network
      staleTime: 0,
      cacheFirst: false,
    },
  );

  // After 5 seconds of loading, we add a "Still loading..." message to the UI
  useEffect( () => {
    // Reset if we get data
    if ( data !== undefined && !isFetching ) {
      setShowStillLoadingMessage( false );
      return undefined;
    }

    // Don't set timer if not loading
    if ( !isFetching ) {
      return undefined;
    }

    const timer = setTimeout( () => {
      if ( data === undefined && isFetching ) {
        setShowStillLoadingMessage( true );
      }
    }, LOADING_TIMEOUT );

    // eslint-disable-next-line consistent-return
    return () => clearTimeout( timer );
  }, [data, isFetching] );

  // Reset when user manually retries
  useEffect( () => {
    if ( isFetching ) {
      setShowStillLoadingMessage( false );
    }
  }, [isFetching] );

  // Stable sort: unviewed notifications float to the top, newest-first
  // within each group (the server already returns pages newest-first). One
  // viewed while the list was loading can be in both an unviewed and a viewed page.
  const notifications = useMemo(
    ( ) => uniqBy( flatten( data?.pages ), "id" ).sort(
      ( a: Notification, b: Notification ) => Number( a.viewed ) - Number( b.viewed ),
    ),
    [data],
  );

  return {
    refetch,
    isError,
    isFetching,
    isFetchingNextPage,
    isInitialLoading,
    showStillLoadingMessage,
    // Disable fetchNextPage if signed out
    fetchNextPage: currentUser
      ? fetchNextPage
      : ( ) => undefined,
    notifications,
  };
};

export default useInfiniteNotificationsScroll;
