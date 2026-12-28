import { useNavigation } from "@react-navigation/native";
import { useQueryClient } from "@tanstack/react-query";
import classnames from "classnames";
import ObsNotification from "components/Notifications/ObsNotification";
import { Pressable, View } from "components/styledComponents";
import React, { useState } from "react";
import markUpdatesViewedOnce from "sharedHelpers/markUpdatesViewedOnce";
import { useAuthenticatedMutation, useLayoutPrefs } from "sharedHooks";
import type { Notification } from "sharedHooks/useInfiniteNotificationsScroll";
import {
  markObservationNotificationsViewedLocally,
} from "sharedHooks/useUnviewedNotificationsCount";
import { OBS_DETAILS_TAB } from "stores/createLayoutSlice";
import useStore from "stores/useStore";

interface Props {
  notification: Notification;
}

const NotificationsListItem = ( { notification }: Props ) => {
  const { setObsDetailsTab } = useLayoutPrefs( );
  const navigation = useNavigation( );
  const queryClient = useQueryClient( );
  // The list reuses this component for other notifications as it scrolls or
  // reorders, so remember which one was tapped rather than just that one was
  const [tappedId, setTappedId] = useState<number | null>( null );

  const viewedStatus = notification.viewed || tappedId === notification.id;
  const setObservationMarkedAsViewedAt = useStore(
    state => state.setObservationMarkedAsViewedAt,
  );

  const { mutate: markViewed } = useAuthenticatedMutation(
    ( params: { id: string }, optsWithAuth ) => markUpdatesViewedOnce( params, optsWithAuth ),
    {
      onSuccess: ( ) => {
        setObservationMarkedAsViewedAt( new Date( ) );
      },
    },
  );

  return (
    <Pressable
      accessibilityRole="button"
      className={classnames(
        "flex-row items-center justify-between pl-[15px] py-[11px]",
        {
          "bg-inatGreen/10": !viewedStatus,
          "bg-white": viewedStatus,

        },
      )}
      onPress={( ) => {
        setTappedId( notification.id );
        markObservationNotificationsViewedLocally( queryClient, notification.resource_uuid );
        if ( !notification.viewed ) {
          markViewed( { id: notification.resource_uuid } );
        }
        setObsDetailsTab( OBS_DETAILS_TAB.ACTIVITY );
        navigation.push( "ObsDetails", {
          uuid: notification.resource_uuid,
          targetActivityItemID: notification.identification_id || notification.comment_id,
          // Fetched with every field ObsDetails needs, so it opens straight away
          preloadedObservation: notification.resource,
        } );
      }}
    >
      <ObsNotification notification={notification} />
      <View className="pr-[20px] pl-2">
        <View
          className={classnames(
            "h-[10px] w-[10px] rounded-full",
            viewedStatus
              ? "border border-lightGray"
              : "bg-inatGreen",
          )}
        />
      </View>
    </Pressable>
  );
};

export default NotificationsListItem;
