import React from "react";
import { StyleSheet } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import type { CropPanContext } from "sharedHelpers/cropPanTranslateLimits";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { computeContainRect } from "sharedHelpers/normalizedCropTypes";
import type { ImageZoomTransformRefs } from "sharedHooks/imageZoom/readImageZoomTransform";

export interface PhotoBox {
  crop: NormalizedCrop;
  color: string;
}

const styles = StyleSheet.create( {
  box: {
    borderWidth: 2,
    position: "absolute",
  },
} );

interface Props {
  box: PhotoBox;
  context: CropPanContext;
  transform: ImageZoomTransformRefs;
}

// Outlines part of a zoomable photo. Drawn over the zoomed layer rather than in
// it, so the line stays as thin however far the photo is zoomed.
const ZoomedBox = ( { box, context, transform }: Props ) => {
  const { crop, color } = box;
  const {
    imageWidth, imageHeight, viewportWidth, viewportHeight,
  } = context;
  const { scale, translate, focal } = transform;
  const { x: translateX, y: translateY } = translate;
  const { x: focalX, y: focalY } = focal;

  const rectStyle = useAnimatedStyle( ( ) => {
    const photo = computeContainRect( viewportWidth, viewportHeight, imageWidth, imageHeight );
    const zoom = scale.get( );
    const centerX = viewportWidth / 2;
    const centerY = viewportHeight / 2;
    return {
      left: centerX + translateX.get( ) + focalX.get( )
        + zoom * ( photo.left + crop.x * photo.width - centerX ),
      top: centerY + translateY.get( ) + focalY.get( )
        + zoom * ( photo.top + crop.y * photo.height - centerY ),
      width: zoom * crop.w * photo.width,
      height: zoom * crop.h * photo.height,
    };
  }, [crop, imageHeight, imageWidth, viewportHeight, viewportWidth] );

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.box, { borderColor: color }, rectStyle]}
      testID={`ZoomedBox.${color}`}
    />
  );
};

export default ZoomedBox;
