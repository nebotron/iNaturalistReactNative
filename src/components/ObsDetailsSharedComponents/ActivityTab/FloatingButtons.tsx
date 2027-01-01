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
      className="flex-row items-center gap-x-3 bg-white pt-4 pb-4 px-6"
      style={DROP_SHADOW}
    >
      <Button
        text={t( "COMMENT" )}
        onPress={openAddCommentSheet}
        className="flex-1"
        testID="ObsDetail.commentButton"
        disabled={showAddCommentSheet}
        accessibilityHint={t( "Opens-add-comment-form" )}
      />
      <Button
        text={t( "SUGGEST-ID" )}
        onPress={navToSuggestions}
        className="flex-1"
        testID="ObsDetail.cvSuggestionsButton"
        accessibilityRole="link"
        accessibilityHint={t( "Shows-identification-suggestions" )}
      />
      <MarkCaptiveButton observation={observation} onMarked={refetchRemoteObservation} />
    </View>
  );
};

export default FloatingButtons;
