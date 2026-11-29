import { BackButton } from "components/SharedComponents";
import { View } from "components/styledComponents";
import React from "react";

interface Props {
  // Buttons for the shown photo, on the right of the back button
  actions?: React.ReactNode;
  onClose: ( ) => void;
}

const MediaViewerHeader = ( { actions, onClose }: Props ) => (
  <View className="flex-row min-h-[44] justify-between items-center pr-4">
    <BackButton
      inCustomHeader
      color="white"
      onPress={onClose}
    />
    {actions}
  </View>
);

export default MediaViewerHeader;
