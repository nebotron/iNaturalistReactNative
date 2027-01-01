import MarkCaptiveButton from "components/ObsDetailsSharedComponents/MarkCaptiveButton";
import {
  Button,
} from "components/SharedComponents";
import { View } from "components/styledComponents";
import type { ComponentProps } from "react";
import React from "react";
import {
  useTranslation,
} from "sharedHooks";
import { getShadow } from "styles/global";

const DROP_SHADOW = getShadow( {
  offsetHeight: -3,
  shadowOpacity: 0.2,
} );

// Small enough for three buttons to fit side by side, each on one line, on a
// 375 pt wide phone
const BUTTON_PROPS = {
  adjustsFontSizeToFit: true,
  className: "flex-1 px-1.5",
  maxFontSizeMultiplier: 1.1,
  textClassName: "text-xs tracking-wide",
};

interface Props {
  navToSuggestions: ( ) => void;
  observation: ComponentProps<typeof MarkCaptiveButton>["observation"];
  refetchRemoteObservation: ( ) => void;
  showAddCommentSheet: boolean;
  openAddCommentSheet: ( ) => void;
}

const FloatingButtons = ( {
  navToSuggestions,
  observation,
  refetchRemoteObservation,
  openAddCommentSheet,
  showAddCommentSheet,
}: Props ) => {
  const { t } = useTranslation( );

  return (
    <View
      className="flex-row gap-x-2 bg-white py-4 px-4"
      style={DROP_SHADOW}
    >
      <Button
        // eslint-disable-next-line react/jsx-props-no-spreading
        {...BUTTON_PROPS}
        text={t( "COMMENT" )}
        onPress={openAddCommentSheet}
        testID="ObsDetail.commentButton"
        disabled={showAddCommentSheet}
        accessibilityHint={t( "Opens-add-comment-form" )}
      />
      <Button
        // eslint-disable-next-line react/jsx-props-no-spreading
        {...BUTTON_PROPS}
        text={t( "SUGGEST-ID" )}
        onPress={navToSuggestions}
        testID="ObsDetail.cvSuggestionsButton"
        accessibilityRole="link"
        accessibilityHint={t( "Shows-identification-suggestions" )}
      />
      <MarkCaptiveButton
        observation={observation}
        onMarked={refetchRemoteObservation}
        buttonProps={BUTTON_PROPS}
      />
    </View>
  );
};

export default FloatingButtons;
