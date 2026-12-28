import { useFocusEffect } from "@react-navigation/native";
import { NotificationOnboarding } from "components/OnboardingModal/PivotCards";
import { Tabs, ViewWrapper } from "components/SharedComponents";
import { RealmContext } from "providers/contexts";
import React, { useCallback, useState } from "react";
import {
  useCurrentUser, useLayoutPrefs, useTranslation, useUnviewedNotificationsCount,
} from "sharedHooks";

import MessagesList from "./MessagesList";
import NotificationsContainer from "./NotificationsContainer";
import NotificationsTab, { MESSAGES_TAB, NOTIFICATIONS_TAB } from "./NotificationsTab";

const { useRealm } = RealmContext;

const Notifications = ( ) => {
  const [activeTab, setActiveTab] = useState<
    typeof NOTIFICATIONS_TAB | typeof MESSAGES_TAB
  >( NOTIFICATIONS_TAB );
  const { t } = useTranslation();
  const { isDefaultMode } = useLayoutPrefs( );
  const currentUser = useCurrentUser( );
  const { refetch: refetchUnviewedCount } = useUnviewedNotificationsCount( );

  useFocusEffect(
    useCallback( ( ) => {
      refetchUnviewedCount( );
    }, [refetchUnviewedCount] ),
  );

  const realm = useRealm();
  const localObservationCount = realm.objects( "Observation" ).length;

  return (
    <ViewWrapper>
      <Tabs
        tabs={[
          {
            id: NOTIFICATIONS_TAB,
            text: t( "NOTIFICATIONS" ),
            onPress: () => setActiveTab( NOTIFICATIONS_TAB ),
          },
          {
            id: MESSAGES_TAB,
            text: t( "MESSAGES--notifications" ),
            onPress: () => setActiveTab( MESSAGES_TAB ),
          },
        ]}
        activeId={activeTab}
        TabComponent={NotificationsTab}
      />
      {activeTab === NOTIFICATIONS_TAB && (
        <NotificationsContainer
          currentUser={currentUser}
          onRefresh={refetchUnviewedCount}
        />
      )}
      {activeTab === MESSAGES_TAB && <MessagesList />}
      <NotificationOnboarding
        triggerCondition={
          isDefaultMode && !!currentUser && localObservationCount < 10
        }
      />
    </ViewWrapper>
  );
};

export default Notifications;
