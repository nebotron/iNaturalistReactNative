import { useRoute } from "@react-navigation/native";
import { Body1 } from "components/SharedComponents";
import type { NoBottomTabStackScreenProps, TabStackScreenProps } from "navigation/types";
import React from "react";
import { useTranslation } from "sharedHooks";

import SuggestionsLoading from "./SuggestionsLoading";

interface Props {
  forSound?: boolean;
  hasTopSuggestion?: boolean;
  isLoading: boolean;
  onTaxonChosen: ( ) => void;
}

const SuggestionsEmpty = ( {
  forSound = false,
  hasTopSuggestion = false,
  isLoading,
  onTaxonChosen,
}: Props ) => {
  const { t } = useTranslation( );
  const { params } = useRoute<
    NoBottomTabStackScreenProps<"Suggestions">["route"] &
    TabStackScreenProps<"Suggestions">["route"]
  >( );
  // Suggestions can be rendered with no route params at all (e.g. when the
  // persisted navigation state restores this screen on launch), and
  // destructuring them unguarded took down the whole app through the
  // ErrorBoundary. lastScreen is optional here anyway.
  const { lastScreen } = params || {};

  const textClass = "mt-10 px-10 text-center";

  if ( isLoading ) {
    return (
      <SuggestionsLoading
        onTaxonChosen={onTaxonChosen}
      />
    );
  }
  if ( !hasTopSuggestion ) {
    return (
      <>
        <Body1 className={textClass}>
          {forSound
            ? t( "iNaturalist-has-no-ID-suggestions-for-this-sound" )
            : t( "iNaturalist-has-no-ID-suggestions-for-this-photo" )}
        </Body1>
        {lastScreen === "CameraWithDevice" && (
          <Body1 className={textClass}>
            {t( "You-can-upload-this-observation-to-our-community" )}
          </Body1>
        )}
      </>
    );
  }
  return null;
};

export default SuggestionsEmpty;
