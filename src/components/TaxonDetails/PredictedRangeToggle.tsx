import classnames from "classnames";
import { Body4 } from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import React from "react";
import { useTranslation } from "sharedHooks";
import useStore from "stores/useStore";
import { getShadow } from "styles/global";

// The color scripts/species_range/export_app.py draws ranges in
const RANGE_COLOR = "#6a4ce2";
const HIDDEN_STYLE = { borderColor: RANGE_COLOR };
const SHOWN_STYLE = { ...HIDDEN_STYLE, backgroundColor: RANGE_COLOR };

// Key for the shaded area on a species map, which also shows and hides it
const PredictedRangeToggle = ( ) => {
  const { t } = useTranslation( );
  const isShown = useStore( state => state.layout.showPredictedRange );
  const setIsShown = useStore( state => state.layout.setShowPredictedRange );

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={t( "Predicted-range" )}
      accessibilityState={{ checked: isShown }}
      className="absolute top-3 self-center flex-row items-center bg-white rounded-full px-3 py-2"
      hitSlop={8}
      onPress={( ) => setIsShown( !isShown )}
      style={getShadow( )}
      testID="PredictedRangeToggle"
    >
      <View
        className="w-3 h-3 mr-2 rounded-sm border"
        style={isShown
          ? SHOWN_STYLE
          : HIDDEN_STYLE}
      />
      <Body4 className={classnames( { "line-through": !isShown } )}>
        {t( "Predicted-range" )}
      </Body4>
    </Pressable>
  );
};

export default PredictedRangeToggle;
