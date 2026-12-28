import {
  TransparentCircleButton,
} from "components/SharedComponents";
import React from "react";
import { Alert } from "react-native";
import useTranslation from "sharedHooks/useTranslation";

import OverlayIconButton from "./OverlayIconButton";

interface Props {
  attribution?: string;
  licenseCode?: string;
  optionalClasses?: string;
  // Draw a shadowed icon straight over the photo instead of a backing circle
  overlay?: boolean;
}

const AttributionButton = ( {
  attribution,
  licenseCode,
  optionalClasses,
  overlay,
}: Props ) => {
  const { t } = useTranslation( );
  const usableAttribution = attribution || t( "all-rights-reserved" );
  const icon = licenseCode?.match( /^cc/ )
    ? "creative-commons"
    : "copyright";
  const showAttribution = ( ) => Alert.alert( t( "Copyright" ), usableAttribution );
  return overlay
    ? (
      <OverlayIconButton
        testID="AttributionButton"
        onPress={showAttribution}
        icon={icon}
        accessibilityLabel={usableAttribution}
        className={optionalClasses}
      />
    )
    : (
      <TransparentCircleButton
        testID="AttributionButton"
        onPress={showAttribution}
        icon={icon}
        accessibilityLabel={usableAttribution}
        optionalClasses={optionalClasses}
      />
    );
};

export default AttributionButton;
