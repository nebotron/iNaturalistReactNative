import { INatIconButton } from "components/SharedComponents";
import React from "react";
import type { GestureResponderEvent } from "react-native";
import { getShadow } from "styles/global";
import colors from "styles/tailwindColors";

// A shadow for controls drawn straight over the photo, as the grid's photo
// overlays are, so white stays legible on a light photo. Only iOS draws a
// view's shadow from its contents; elevation needs a background, so it's off.
export const OVERLAY_SHADOW = getShadow( {
  elevation: 0,
  offsetHeight: 1,
  shadowColor: "rgba(0, 0, 0, 0.75)",
  shadowOpacity: 1,
  shadowRadius: 3,
} );

interface Props {
  accessibilityLabel: string;
  className?: string;
  icon: string;
  onPress: ( _event: GestureResponderEvent ) => void;
  testID?: string;
}

// A white icon over the photo with a drop shadow instead of a backing circle,
// so the controls cover as little of the photo as they can.
const OverlayIconButton = ( {
  accessibilityLabel,
  className,
  icon,
  onPress,
  testID,
}: Props ) => (
  <INatIconButton
    accessibilityLabel={accessibilityLabel}
    className={className}
    color={colors.white}
    dropShadow
    icon={icon}
    onPress={onPress}
    size={22}
    testID={testID}
  />
);

export default OverlayIconButton;
