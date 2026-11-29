import { BackButton } from "components/SharedComponents";
import { View } from "components/styledComponents";
import React from "react";

import { OVERLAY_SHADOW } from "./OverlayIconButton";

interface Props {
  // Buttons for the shown photo, on the right of the back button
  actions?: React.ReactNode;
  onClose: ( ) => void;
}

const MediaViewerHeader = ( { actions, onClose }: Props ) => (
  <View
    className="flex-row min-h-[44] justify-between items-center pr-2"
    pointerEvents="box-none"
  >
    <View style={OVERLAY_SHADOW}>
      <BackButton
        inCustomHeader
        color="white"
        onPress={onClose}
      />
    </View>
    {actions}
  </View>
);

export default MediaViewerHeader;
