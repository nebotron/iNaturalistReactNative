import React from "react";
import type { ViewProps } from "react-native";
import { Platform, requireNativeComponent, StyleSheet } from "react-native";
import Animated, { isSharedValue, useAnimatedProps } from "react-native-reanimated";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import type { BrightnessGain } from "sharedHooks/useIdentifyPhotoBrightness";

interface NativeProps extends ViewProps {
  uri: string;
  gain: number;
  maxPixelSize?: number;
  cropRect?: number[];
  preload?: boolean;
}

// The native view (ios/iNaturalistReactNative/ImageCropper.m) draws the photo
// through the same GPU exposure filter the crop writer bakes into the saved
// file, so the preview matches what's saved. iOS only: elsewhere the photo
// falls back to React Native's filter brightness(). Registered once here:
// requireNativeComponent throws when a name is registered twice.
const NativeExposureImage = Platform.OS === "ios"
  ? Animated.createAnimatedComponent(
    requireNativeComponent<NativeProps>( "ExposureImageView" ),
  )
  : null;

export const exposureOverlaySupported = NativeExposureImage !== null;

interface Props {
  uri: string;
  brightness: BrightnessGain;
  // Long side to decode the photo at; the native default when absent.
  maxPixelSize?: number;
  // The only part of the photo to keep and draw, where the whole photo would
  // show it, for a photo framed on a small subject.
  cropRect?: NormalizedCrop;
}

// Laid over the plain photo (same frame, "contain"); it draws nothing while the
// gain is 1, so the photo and its sharper zoom copies show through.
const ExposureImageOverlay = ( {
  uri, brightness, maxPixelSize, cropRect,
}: Props ) => {
  const animatedProps = useAnimatedProps( ( ) => ( {
    gain: isSharedValue( brightness )
      ? brightness.get( )
      : brightness,
  } ), [brightness] );

  if ( !NativeExposureImage ) return null;
  return (
    <NativeExposureImage
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      uri={uri}
      maxPixelSize={maxPixelSize}
      cropRect={cropRect && [cropRect.x, cropRect.y, cropRect.w, cropRect.h]}
      // A slider is about to drive the gain: decode the photo now so the
      // first frame of a drag is already adjusted.
      preload={isSharedValue( brightness )}
      animatedProps={animatedProps}
    />
  );
};

export default ExposureImageOverlay;
