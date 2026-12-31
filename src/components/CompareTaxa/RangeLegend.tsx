import classnames from "classnames";
import { Body4 } from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import React from "react";
import { getShadow } from "styles/global";

import type { ComparedRange } from "./fetchComparedRanges";

interface Props {
  className?: string;
  hiddenIds: number[];
  onToggle: ( taxonId: number ) => void;
  ranges: ComparedRange[];
}

// Which color each taxon is on the map. Tapping one shows or hides it
const RangeLegend = ( {
  className, hiddenIds, onToggle, ranges,
}: Props ) => (
  <View
    className={classnames( "flex-row flex-wrap gap-2", className )}
    pointerEvents="box-none"
  >
    {ranges.map( ( { taxon, color } ) => {
      const isShown = !hiddenIds.includes( taxon.id );
      const keyColor = `rgb(${color.join( "," )})`;
      return (
        <Pressable
          key={taxon.id}
          accessibilityLabel={taxon.name}
          accessibilityRole="switch"
          accessibilityState={{ checked: isShown }}
          className="max-w-full flex-row items-center bg-white rounded-full px-3 py-2"
          hitSlop={4}
          onPress={( ) => onToggle( taxon.id )}
          style={getShadow( )}
          testID={`RangeLegend.${taxon.id}`}
        >
          <View
            className="w-3 h-3 mr-2 rounded-sm border"
            style={{
              borderColor: keyColor,
              backgroundColor: isShown
                ? keyColor
                : undefined,
            }}
          />
          <Body4
            className={classnames( "shrink", { "line-through": !isShown } )}
            numberOfLines={1}
          >
            {taxon.name}
          </Body4>
        </Pressable>
      );
    } )}
  </View>
);

export default RangeLegend;
