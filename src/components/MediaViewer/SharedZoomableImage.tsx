import CachedImage, { decodesWithFasterImage } from "components/SharedComponents/CachedImage";
import type { ForwardRefRenderFunction } from "react";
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
import { Platform, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";
import Animated, {
  isSharedValue,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedStyle,
} from "react-native-reanimated";
import { clampToCropPanLimits } from "sharedHelpers/cropPanTranslateLimits";
import type { ImageZoomTransform } from "sharedHelpers/imageZoomTransformToCrop";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import transformZoomedAroundCentre from "sharedHelpers/transformZoomedAroundCentre";
import type { ImageZoomTransformRefs } from "sharedHooks/imageZoom/readImageZoomTransform";
import readImageZoomTransform from "sharedHooks/imageZoom/readImageZoomTransform";
import type { ImageZoomProps, ImageZoomRef } from "sharedHooks/imageZoom/types";
import { useZoomable } from "sharedHooks/imageZoom/useZoomable";
import type { BrightnessGain } from "sharedHooks/useIdentifyPhotoBrightness";

import ExposureImageOverlay, { exposureOverlaySupported } from "./ExposureImageOverlay";
import type { PhotoBox } from "./ZoomedBox";
import ZoomedBox from "./ZoomedBox";

// The exposure preview's decode for a photo drawn at full resolution; the
// native view caps any larger request at this.
const EXPOSURE_FULL_PIXEL_SIZE = 4096;

export interface DetailRegion {
  crop: NormalizedCrop;
  frame: { left: number; top: number; width: number; height: number };
}

export type SharedZoomableImageRef = ImageZoomRef & {
  readTransform: ( ) => ImageZoomTransform;
  applyTransform: ( transform: ImageZoomTransform ) => void;
  // Zooms to scale, keeping what's at the given point of the view there, then
  // as far within cropPanContext's limits as a gesture would leave it. Worked
  // out on the UI thread: the zoom slider calls this every frame, and reading
  // the transform into JS first stops JS until the UI thread answers.
  zoomAround: ( scale: number, centreX: number, centreY: number ) => void;
  // The laid-out size of the zoom viewport, or null before the first layout.
  readViewSize: ( ) => { width: number; height: number } | null;
};

const styles = StyleSheet.create( {
  image: {
    flex: 1,
    overflow: "hidden",
  },
  region: {
    position: "absolute",
  },
} );

type SharedZoomableImageProps = ImageZoomProps & {
  // Exposure gain (2^stops), drawn by ExposureImageOverlay with the same GPU
  // filter the saved crop is written with. A shared value (the exposure
  // slider's) updates on the UI thread.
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
  // Keep only this part of the sharper copy, drawn at frame (in the view's
  // points, before the zoom transform): a tile framed on a small subject
  // shows a few hundred pixels of a copy decoded at thousands. iOS only.
  detailRegion?: DetailRegion;
  // Outlined on the photo. Needs cropPanContext, for the photo's shape.
  boxes?: PhotoBox[];
  onLongPress?: () => void;
  onScaleChange?: ( scale: number ) => void;
  onImageDimensionsChange?: ( dims: { width: number; height: number } ) => void;
  onLoad?: () => void;
  onError?: () => void;
};

// React Native's filter brightness(), always attached so switching between a
// live and a fixed gain (paging the media viewer) never leaves a stale filter
// behind; a gain of 1 is an empty filter. iOS draws brightness() as a
// multiply-blended layer that shows its own grey or white wherever nothing is
// beneath it, so while that filter is on the layer gets a black backing.
const useFilterBrightnessStyle = ( brightness: BrightnessGain ) => useAnimatedStyle( ( ) => {
  const gain = isSharedValue( brightness )
    ? brightness.get( )
    : brightness;
  return gain === 1
    ? { filter: [], backgroundColor: "transparent" }
    : { filter: [{ brightness: gain }], backgroundColor: "black" };
}, [brightness] );

// Where the native exposure overlay is available (iOS) it draws the
// brightness, through the same GPU filter the saved crop is written with, so
// there's no style to animate: each animated style holds shared values and a
// UI-thread mapper for as long as its photo tile is mounted.
const useBrightnessStyle = exposureOverlaySupported
  ? ( ) => undefined
  : useFilterBrightnessStyle;

// A component, so photos nobody is listening to don't each run a UI-thread
// reaction
const ScaleReporter = ( { scale, onScaleChange }: {
  scale: SharedValue<number>;
  onScaleChange: ( scale: number ) => void;
} ) => {
  useAnimatedReaction(
    ( ) => scale.value,
    value => {
      runOnJS( onScaleChange )( value );
    },
    [onScaleChange, scale],
  );
  return null;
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
    onInteractionStart,
    onInteractionEnd,
    onPinchStart,
    onPinchEnd,
    onPanStart,
    onPanEnd,
    onSingleTap,
    onDoubleTap,
    onProgrammaticZoom,
    onLayout,
    style = {},
    testID,
    cropPanContext,
    onSwipeToClose,
    gestureLock,
    brightness = 1,
    fullResolution,
    maxPixelSize,
    detail = false,
    detailUri,
    detailRegion,
    boxes,
    onLongPress,
    onScaleChange,
    onImageDimensionsChange,
    onLoad,
    onError,
  },
  ref,
) => {
  const transformRef = useRef<ImageZoomTransformRefs | null>( null );
  const viewSizeRef = useRef<{ width: number; height: number } | null>( null );
  const brightnessStyle = useBrightnessStyle( brightness );
  // Mounted only where a gain can apply, so plain photos cost nothing extra.
  const showExposureOverlay = exposureOverlaySupported
    && !!uri
    && ( isSharedValue( brightness ) || brightness !== 1 );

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
    onInteractionStart,
    onInteractionEnd,
    onPinchStart,
    onPinchEnd,
    onPanStart,
    onPanEnd,
    onSingleTap,
    onDoubleTap,
    onProgrammaticZoom,
    onLayout,
    ref: undefined,
    cropPanContext,
    onSwipeToClose,
    gestureLock,
  } );

  useEffect( ( ) => {
    transformRef.current = transform;
  }, [transform] );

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
    zoomAround: ( toScale, centreX, centreY ) => {
      const refs = transformRef.current;
      if ( !refs ) return;
      const { scale: scaleValue, translate, focal } = refs;
      runOnUI( ( ) => {
        "worklet";

        const zoomed = transformZoomedAroundCentre(
          {
            scale: scaleValue.get( ),
            translateX: translate.x.get( ),
            translateY: translate.y.get( ),
            focalX: focal.x.get( ),
            focalY: focal.y.get( ),
          },
          toScale,
          centreX,
          centreY,
        );
        applyTransform( cropPanContext
          ? clampToCropPanLimits( cropPanContext, zoomed )
          : zoomed );
      } )( );
    },
    readViewSize: ( ) => viewSizeRef.current,
  } ), [applyTransform, cropPanContext, reset, zoom] );

  const detailSource = detailUri || uri;
  const showDetail = !!detail && !!maxPixelSize
    && decodesWithFasterImage( detailSource, fullResolution );
  const detailMaxPixelSize = detail === true
    ? undefined
    : detail || undefined;
  const region = Platform.OS === "ios"
    ? detailRegion
    : undefined;
  const detailKey = `${detailSource}|${String( detail )}|${region
    ? Object.values( region.crop ).join( "," )
    : ""}`;
  // The sharper copy last drawn, kept up under a new one until that loads so
  // the photo doesn't drop back to its tile-sized decode in between
  const [drawnDetail, setDrawnDetail] = useState<{
    key: string;
    uri: string;
    maxPixelSize?: number;
    region?: DetailRegion;
  } | null>( null );
  const handleDetailLoad = useCallback( ( ) => {
    setDrawnDetail( {
      key: detailKey, uri: detailSource, maxPixelSize: detailMaxPixelSize, region,
    } );
  }, [detailKey, detailSource, detailMaxPixelSize, region] );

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
        {!!onScaleChange && (
          <ScaleReporter scale={transform.scale} onScaleChange={onScaleChange} />
        )}
        {
          // CachedImage rather than Animated.Image so full-screen photos,
          // the IDing game and the crop editor read from the same disk cache
          // as the grids that prefetched them. The transform stays on this
          // wrapper because CachedImage renders a native view underneath.
          // Brightness filters this whole transformed layer.
        }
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
                  className={drawnDetail.region
                    ? undefined
                    : "absolute inset-0"}
                  style={drawnDetail.region
                    ? [styles.region, drawnDetail.region.frame]
                    : undefined}
                  source={{ uri: drawnDetail.uri }}
                  fullResolution={fullResolution}
                  maxPixelSize={drawnDetail.maxPixelSize}
                  cropRect={drawnDetail.region?.crop}
                  resizeMode={drawnDetail.region
                    ? "fill"
                    : "contain"}
                />
              ),
              <CachedImage
                key={detailKey}
                className={region
                  ? undefined
                  : "absolute inset-0"}
                style={region
                  ? [styles.region, region.frame]
                  : undefined}
                source={{ uri: detailSource }}
                fullResolution={fullResolution}
                maxPixelSize={detailMaxPixelSize}
                cropRect={region?.crop}
                resizeMode={region
                  ? "fill"
                  : "contain"}
                onLoad={handleDetailLoad}
              />,
            ]
          }
          {
            // Under the sharper copy's, as the photo is under its sharper copy,
            // for what a pinch uncovers around its region until the whole loads
            showExposureOverlay && showDetail && (
              <ExposureImageOverlay
                uri={uri}
                brightness={brightness}
                maxPixelSize={maxPixelSize}
              />
            )
          }
          {showExposureOverlay && (
            <ExposureImageOverlay
              uri={showDetail
                ? detailSource
                : uri}
              brightness={brightness}
              // As sharp as the sharpest copy beneath it; a whole-file
              // detail copy is capped natively.
              maxPixelSize={showDetail
                ? detailMaxPixelSize ?? EXPOSURE_FULL_PIXEL_SIZE
                : maxPixelSize ?? ( fullResolution
                  ? EXPOSURE_FULL_PIXEL_SIZE
                  : undefined )}
              // Only the framed part of a photo framed on a small subject: 4096
              // pixels of one is 43MB, and up to 10 of those were held at once
              // in Group Photos (Dec 30)
              cropRect={showDetail
                ? region?.crop
                : undefined}
            />
          )}
        </Animated.View>
        {cropPanContext && boxes?.map( box => (
          <ZoomedBox
            key={box.color}
            box={box}
            context={cropPanContext}
            transform={transform}
          />
        ) )}
      </View>
    </GestureDetector>
  );
};

export default forwardRef( SharedZoomableImage );
