import { OVERLAY_SHADOW } from "components/MediaViewer/OverlayIconButton";
import {
  BackButton,
} from "components/SharedComponents";
import { View } from "components/styledComponents";
import React from "react";
import colors from "styles/tailwindColors";

import TaxonDetailsTitle from "./TaxonDetailsTitle";

interface Props {
  // Buttons for the shown photo, at the right end of the row
  actions?: React.ReactNode;
  onClose: () => void;
  showSpeciesSeenCheckmark: boolean;
  taxon?: {
    rank: string;
    rank_level: number;
    id: number;
  };
}

const BACK_BUTTON_STYLE = {
  marginLeft: 10,
};

const TaxonDetailsMediaViewerHeader = ( {
  actions,
  onClose,
  showSpeciesSeenCheckmark,
  taxon,
}: Props ) => (
  // Drawn over the photo, so white with a shadow like the rest of the viewer
  <View className="w-full flex-row pt-4 pb-4 pr-2 items-start" pointerEvents="box-none">
    <View style={OVERLAY_SHADOW}>
      <BackButton
        inCustomHeader
        color={colors.white}
        customStyles={BACK_BUTTON_STYLE}
        onPress={onClose}
      />
    </View>
    <View className="flex-1" style={OVERLAY_SHADOW} pointerEvents="box-none">
      <TaxonDetailsTitle
        optionalClasses="text-white"
        taxon={taxon}
        showSpeciesSeenCheckmark={showSpeciesSeenCheckmark}
      />
    </View>
    {actions}
  </View>
);

export default TaxonDetailsMediaViewerHeader;
