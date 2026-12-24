import { useCallback, useEffect, useRef } from "react";
import type {
  AnimatableValue,
  AnimationCallback,
} from "react-native-reanimated";
import {
  runOnJS,
  useSharedValue,
} from "react-native-reanimated";

import type { OnResetAnimationEndCallback } from "./types";
import { ANIMATION_VALUE } from "./types";

type OnAnimationEndCallback = AnimationCallback extends (
  ...a: infer I
) => infer O
  ? (
      interactionId: string,
      value: ANIMATION_VALUE,
      lastValue: number,
      ...a: I
    ) => O
  : never;

type EndValues = Record<
  ANIMATION_VALUE,
  {
    lastValue: number;
    finished?: boolean;
    current?: AnimatableValue;
  }
>;
type PartialEndValues = Partial<EndValues>;
type InteractionEndValues = Record<string, PartialEndValues>;

const ANIMATION_VALUES = [
  ANIMATION_VALUE.SCALE,
  ANIMATION_VALUE.FOCAL_X,
  ANIMATION_VALUE.FOCAL_Y,
  ANIMATION_VALUE.TRANSLATE_X,
  ANIMATION_VALUE.TRANSLATE_Y,
];

const isAnimationComplete = (
  endValues: PartialEndValues,
): endValues is EndValues => {
  "worklet";

  return ANIMATION_VALUES.every( item => !!endValues[item] );
};

export const useAnimationEnd = (
  onResetAnimationEnd?: OnResetAnimationEndCallback,
) => {
  const endValues = useSharedValue<InteractionEndValues>( {} );
  // Called through a stable function, so a new callback from the parent each
  // render doesn't make reset (and every gesture built on it) new as well
  const onResetAnimationEndRef = useRef( onResetAnimationEnd );
  useEffect( ( ) => {
    onResetAnimationEndRef.current = onResetAnimationEnd;
  }, [onResetAnimationEnd] );
  const hasOnResetAnimationEnd = !!onResetAnimationEnd;
  const callOnResetAnimationEnd = useCallback(
    ( ...args: Parameters<OnResetAnimationEndCallback> ) => (
      onResetAnimationEndRef.current?.( ...args ) ),
    [],
  );

  const onAnimationEnd: OnAnimationEndCallback = useCallback(
    ( interactionId, value, lastValue, finished, current ) => {
      "worklet";

      if ( hasOnResetAnimationEnd ) {
        const currentEndValues = endValues.value[interactionId] || {};
        currentEndValues[value] = { lastValue, finished, current };
        if ( isAnimationComplete( currentEndValues ) ) {
          const completed = !Object.values( currentEndValues ).some(
            item => !item.finished,
          );
          runOnJS( callOnResetAnimationEnd )( completed, currentEndValues );
          delete endValues.value[interactionId];
        } else {
          endValues.value[interactionId] = currentEndValues;
        }
      }
    },
    [callOnResetAnimationEnd, endValues, hasOnResetAnimationEnd],
  );

  return { onAnimationEnd };
};
