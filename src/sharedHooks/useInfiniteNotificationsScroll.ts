import { fetchObservationUpdates, fetchRemoteObservations } from "api/observations";
import type {
  ApiNotification,
  ApiObservation,
  ApiObservationsUpdatesParams,
  ApiOpts,
} from "api/types";
import flatten from "lodash/flatten";
import merge from "lodash/merge";
import { RealmContext } from "providers/contexts";
import { useEffect, useMemo, useState } from "react";
import type Realm from "realm";
import Observation from "realmModels/Observation";
import type { UserPojo } from "realmModels/User";
import { useAuthenticatedInfiniteQuery, useCurrentUser } from "sharedHooks";
import { persistedQueryUserKey } from "sharedHooks/useAuthenticatedInfiniteQuery";

const { useRealm } = RealmContext;

const LOADING_TIMEOUT = 5000;

// Extends API response with data we need in this app
export interface Notification extends ApiNotification {
  resource?: ApiObservation;
  viewerOwnsResource?: boolean;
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
  per_page: 30,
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
  const observations: ApiObservation[] | null = await fetchRemoteObservations(
    uuids,
    { fields: NOTIFICATION_OBSERVATION_FIELDS },
    authOptions,
  );
  if ( options.save ) {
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
  allPages: Notification[][],
) => ( lastPage.length > 0
  ? allPages.length + 1
  : undefined );

export async function fetchNotificationsPage(
  notificationParams: ApiObservationsUpdatesParams,
  pageParam: number,
  optsWithAuth: ApiOpts,
  realm: Realm,
  currentUserId?: number,
): Promise<Notification[]> {
  const params = { ...BASE_PARAMS, ...notificationParams, page: pageParam || 1 };

  const response: null | ApiNotification[] = await fetchObservationUpdates(
    params,
    optsWithAuth,
  );

  const updatesWithContent = response?.filter( hasNotifierContent ) || [];
  const obsUUIDs = updatesWithContent.map( obsUpdate => obsUpdate.resource_uuid );
  if ( obsUUIDs.length > 0 ) {
    const observations = await fetchObsByUUIDs(
      obsUUIDs,
      optsWithAuth,
      realm,
      { save: params.observations_by === "owner" },
    );
    if ( observations ) {
      return updatesWithContent.map( ( update: Notification ) => {
        const resource = observations.find(
          ( o: ApiObservation ) => o.uuid === update.resource_uuid,
        );
        update.resource = resource;
        update.viewerOwnsResource = resource?.user?.id === currentUserId;
        return update;
      } );
    }
  }

  return updatesWithContent;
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
    ( { pageParam }: { pageParam: number }, optsWithAuth: ApiOpts ) => fetchNotificationsPage(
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
  // within each group (the server already returns pages newest-first).
  const notifications = useMemo(
    ( ) => flatten( data?.pages ).sort(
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
