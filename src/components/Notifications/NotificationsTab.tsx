import { Heading5 } from "components/SharedComponents";
import type { TabComponentProps } from "components/SharedComponents/Tabs/Tabs";
import { View } from "components/styledComponents";
import React from "react";
import { useUnviewedNotificationsCount } from "sharedHooks";

export const NOTIFICATIONS_TAB = "notifications";
export const MESSAGES_TAB = "messages";

const NotificationsTab = ( { id, text }: TabComponentProps ) => {
  const { unviewedCount } = useUnviewedNotificationsCount( );
  const hasUnviewed = id === NOTIFICATIONS_TAB && ( unviewedCount ?? 0 ) > 0;

  return (
    <View className="flex-row px-1 pt-4 pb-3 justify-center items-center">
      <Heading5
        maxFontSizeMultiplier={1.5}
        numberOfLines={1}
      >
        { text }
      </Heading5>
      { hasUnviewed && (
        <View className="h-[6px] w-[6px] ml-1 rounded-full bg-inatGreen" />
      ) }
    </View>
  );
};

export default NotificationsTab;
