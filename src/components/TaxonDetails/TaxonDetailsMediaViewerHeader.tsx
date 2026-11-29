import {
  BackButton,
} from "components/SharedComponents";
import { View } from "components/styledComponents";
import React from "react";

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
  <View className="bg-white w-full flex-row pt-4 pb-4 pr-4 items-start">
    <BackButton
      inCustomHeader
      customStyles={BACK_BUTTON_STYLE}
      onPress={onClose}
    />
    <View className="flex-1">
      <TaxonDetailsTitle taxon={taxon} showSpeciesSeenCheckmark={showSpeciesSeenCheckmark} />
    </View>
    {actions}
  </View>
);

export default TaxonDetailsMediaViewerHeader;
