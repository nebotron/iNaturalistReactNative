import CachedImage, { decodesWithFasterImage } from "components/SharedComponents/CachedImage";
import type { ForwardRefRenderFunction, ReactNode } from "react";
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { LayoutChangeEvent } from "react-native";
import { StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  isSharedValue,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
} from "react-native-reanimated";
import type { ImageZoomTransform } from "sharedHelpers/imageZoomTransformToCrop";
import type { ImageZoomTransformRefs } from "sharedHooks/imageZoom/readImageZoomTransform";
import readImageZoomTransform from "sharedHooks/imageZoom/readImageZoomTransform";
import type { ImageZoomProps, ImageZoomRef } from "sharedHooks/imageZoom/types";
import { useZoomable } from "sharedHooks/imageZoom/useZoomable";
import type { BrightnessGain } from "sharedHooks/useIdentifyPhotoBrightness";

export type SharedZoomableImageRef = ImageZoomRef & {
  readTransform: ( ) => ImageZoomTransform;
  applyTransform: ( transform: ImageZoomTransform ) => void;
  // The laid-out size of the zoom viewport, or null before the first layout.
  readViewSize: ( ) => { width: number; height: number } | null;
};

const styles = StyleSheet.create( {
  image: {
    flex: 1,
    overflow: "hidden",
  },
} );

type SharedZoomableImageProps = ImageZoomProps & {
  // Exposure gain, drawn with React Native's filter brightness() on the photo's
  // layer. A shared value (the exposure slider's) updates on the UI thread.
  brightness?: BrightnessGain;
  fullResolution?: boolean;
  // Decode the photo at most this many pixels on the long side (see
  // CachedImage), e.g. a grid tile at its own size
  maxPixelSize?: number;
  // A sharper copy drawn over a maxPixelSize photo, for when it's shown (or
  // pinched) larger than that: true decodes the whole file, a number caps it.
  // A layer of its own so the photo underneath stays up while it decodes,
  // rather than the view blanking as it would on a new source.
  detail?: boolean | number;
  // Where the sharper copy loads from, when it isn't uri (e.g. the original
  // of a photo whose tile draws a smaller size). Changing it leaves the photo
  // underneath, and any sharper copy already drawn, up until it loads.
  detailUri?: string;
  onLongPress?: () => void;
  onScaleChange?: ( scale: number ) => void;
  onImageDimensionsChange?: ( dims: { width: number; height: number } ) => void;
  onLoad?: () => void;
  onError?: () => void;
  // Optional custom image renderer. When provided it is drawn inside the
  // zoom-transformed layer instead of the default CachedImage, letting callers
  // use a different image backend while sharing the same gesture engine.
  renderImage?: () => ReactNode;
};

const SharedZoomableImage: ForwardRefRenderFunction<
  SharedZoomableImageRef,
  SharedZoomableImageProps
> = (
  {
    uri = "",
    minScale,
    maxScale,
    scale,
    doubleTapScale,
    maxPanPointers,
    isPanEnabled,
    isSingleFingerPanEnabled,
    isPinchEnabled,
    isSingleTapEnabled,
    isDoubleTapEnabled,
    onInteractionStart,
    onInteractionEnd,
    onPinchStart,
    onPinchEnd,
    onPanStart,
    onPanEnd,
    onSingleTap,
    onDoubleTap,
    onProgrammaticZoom,
    onResetAnimationEnd,
    onLayout,
    style = {},
    testID,
    cropPanContext,
    onSwipeToClose,
    allowLetterboxPan,
    gestureLock,
    brightness = 1,
    fullResolution,
    maxPixelSize,
    detail = false,
    detailUri,
    onLongPress,
    onScaleChange,
    onImageDimensionsChange,
    onLoad,
    onError,
    renderImage,
  },
  ref,
) => {
  const transformRef = useRef<ImageZoomTransformRefs | null>( null );
  const viewSizeRef = useRef<{ width: number; height: number } | null>( null );
  // Always attached, so switching between a live and a fixed gain (paging
  // the media viewer) never leaves a stale filter behind. A gain of 1 is an
  // empty filter, which both platforms draw with no extra layer.
  // iOS draws brightness() as a multiply-blended layer over the whole view,
  // which shows its own grey or white wherever nothing is beneath it, so
  // while a filter is on the layer gets a black backing: the letterbox
  // around a "contain" photo stays black at any exposure.
  const brightnessStyle = useAnimatedStyle( ( ) => {
    const gain = isSharedValue( brightness )
      ? brightness.get( )
      : brightness;
    return gain === 1
      ? { filter: [], backgroundColor: "transparent" }
      : { filter: [{ brightness: gain }], backgroundColor: "black" };
  }, [brightness] );

  const {
    animatedStyle,
    gestures,
    onZoomableLayout,
    transform,
    reset,
    zoom,
    applyTransform,
  } = useZoomable( {
    minScale,
    maxScale,
    scale,
    doubleTapScale,
    maxPanPointers,
    isPanEnabled,
    isSingleFingerPanEnabled,
    isPinchEnabled,
    isSingleTapEnabled,
    isDoubleTapEnabled,
    onInteractionStart,
    onInteractionEnd,
    onPinchStart,
    onPinchEnd,
    onPanStart,
    onPanEnd,
    onSingleTap,
    onDoubleTap,
    onProgrammaticZoom,
    onResetAnimationEnd,
    onLayout,
    ref: undefined,
    cropPanContext,
    onSwipeToClose,
    allowLetterboxPan,
    gestureLock,
  } );

  useEffect( ( ) => {
    transformRef.current = transform;
  }, [transform] );

  useAnimatedReaction(
    ( ) => transform.scale.value,
    scale => {
      if ( onScaleChange ) {
        runOnJS( onScaleChange )( scale );
      }
    },
    [onScaleChange],
  );

  useImperativeHandle( ref, ( ) => ( {
    reset,
    zoom,
    applyTransform,
    readTransform: ( ) => {
      if ( !transformRef.current ) {
        return {
          scale: 1,
          translateX: 0,
          translateY: 0,
          focalX: 0,
          focalY: 0,
        };
      }
      return readImageZoomTransform( transformRef.current );
    },
    readViewSize: ( ) => viewSizeRef.current,
  } ), [applyTransform, reset, zoom] );

  const detailSource = detailUri || uri;
  const showDetail = !!detail && !!maxPixelSize
    && decodesWithFasterImage( detailSource, fullResolution );
  const detailMaxPixelSize = detail === true
    ? undefined
    : detail || undefined;
  const detailKey = `${detailSource}|${String( detail )}`;
  // The sharper copy last drawn, kept up under a new one until that loads so
  // the photo doesn't drop back to its tile-sized decode in between
  const [drawnDetail, setDrawnDetail] = useState<{
    key: string;
    uri: string;
    maxPixelSize?: number;
  } | null>( null );
  const handleDetailLoad = useCallback( ( ) => {
    setDrawnDetail( { key: detailKey, uri: detailSource, maxPixelSize: detailMaxPixelSize } );
  }, [detailKey, detailSource, detailMaxPixelSize] );

  const handleLayout = ( event: LayoutChangeEvent ) => {
    const { width, height } = event.nativeEvent.layout;
    viewSizeRef.current = { width, height };
    onZoomableLayout( event );
  };

  const longPressGesture = useMemo(
    () => ( onLongPress
      ? Gesture.LongPress().runOnJS( true ).onStart( onLongPress )
      : null ),
    [onLongPress],
  );

  const composedGestures = useMemo(
    () => ( longPressGesture
      ? Gesture.Simultaneous( gestures, longPressGesture )
      : gestures ),
    [gestures, longPressGesture],
  );

  // The GestureDetector must attach to a view that is NOT transformed: gesture
  // coordinates (e.g. pinch focalX/focalY) are reported relative to the attached
  // view, so attaching to the transformed image itself creates a feedback loop
  // that makes two-finger panning lag far behind the fingers.
  return (
    <GestureDetector gesture={composedGestures}>
      <View style={[styles.image, style]} onLayout={handleLayout}>
        {renderImage
          ? (
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                animatedStyle,
                brightnessStyle,
              ]}
            >
              {renderImage( )}
            </Animated.View>
          )
          : (
            // CachedImage rather than Animated.Image so full-screen photos,
            // the IDing game and the crop editor read from the same disk cache
            // as the grids that prefetched them. The transform stays on this
            // wrapper because CachedImage renders a native view underneath.
            // Brightness filters this whole transformed layer.
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                animatedStyle,
                brightnessStyle,
              ]}
            >
              <CachedImage
                testID={testID}
                className="w-full h-full"
                source={{ uri }}
                fullResolution={fullResolution}
                resizeMode="contain"
                onLoad={( { width, height } ) => {
                  onImageDimensionsChange?.( { width, height } );
                  onLoad?.( );
                }}
                maxPixelSize={maxPixelSize}
                onError={onError}
              />
              {
                // One keyed list, so the copy being replaced keeps its native
                // view (and its drawn pixels) as it moves from the top slot to
                // the one beneath; as separate elements it would remount
                // blank in between.
                showDetail && [
                  drawnDetail && drawnDetail.key !== detailKey && (
                    <CachedImage
                      key={drawnDetail.key}
                      className="absolute inset-0"
                      source={{ uri: drawnDetail.uri }}
                      fullResolution={fullResolution}
                      maxPixelSize={drawnDetail.maxPixelSize}
                      resizeMode="contain"
                    />
                  ),
                  <CachedImage
                    key={detailKey}
                    className="absolute inset-0"
                    source={{ uri: detailSource }}
                    fullResolution={fullResolution}
                    maxPixelSize={detailMaxPixelSize}
                    resizeMode="contain"
                    onLoad={handleDetailLoad}
                  />,
                ]
              }
            </Animated.View>
          )}
      </View>
    </GestureDetector>
  );
};

export default forwardRef( SharedZoomableImage );
