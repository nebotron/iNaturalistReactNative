import type { SharedValue } from "react-native-reanimated";
import { runOnUISync } from "react-native-worklets";
import type { ImageZoomTransform } from "sharedHelpers/imageZoomTransformToCrop";

export interface ImageZoomTransformRefs {
  scale: SharedValue<number>;
  translate: {
    x: SharedValue<number>;
    y: SharedValue<number>;
  };
  focal: {
    x: SharedValue<number>;
    y: SharedValue<number>;
  };
}

// All five in one trip to the UI thread. Reading a shared value that has changed
// stops JS until the UI thread answers, so reading them one by one during a pan
// or zoom stopped it up to five times (4.2% of JS samples in a session of
// cropping, Dec 25), and could mix positions from different frames.
const readImageZoomTransform = (
  { scale, translate, focal }: ImageZoomTransformRefs,
): ImageZoomTransform => {
  const { x: translateX, y: translateY } = translate;
  const { x: focalX, y: focalY } = focal;
  return runOnUISync( ( ) => {
    "worklet";

    return {
      scale: scale.get( ),
      translateX: translateX.get( ),
      translateY: translateY.get( ),
      focalX: focalX.get( ),
      focalY: focalY.get( ),
    };
  } );
};

export default readImageZoomTransform;
