import { BackButton } from "components/SharedComponents";
import { View } from "components/styledComponents";
import React from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import colors from "styles/tailwindColors";

interface Props {
  onPress: ( ) => void;
}

// The cropper fills the screen, so its back button has to clear the status bar
// itself: iOS keeps taps that land there, and the button does nothing
const CropBackButton = ( { onPress }: Props ) => {
  const insets = useSafeAreaInsets( );
  return (
    <View className="absolute left-0" style={{ top: insets.top }} testID="CropBackButton">
      <BackButton color={colors.white} onPress={onPress} />
    </View>
  );
};

export default CropBackButton;
