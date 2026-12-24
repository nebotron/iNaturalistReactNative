import FineSlider from "components/MediaViewer/FineSlider";
import type { SharedZoomableImageRef } from "components/MediaViewer/SharedZoomableImage";
import SharedZoomableImage from "components/MediaViewer/SharedZoomableImage";
import { INatIcon } from "components/SharedComponents";
import { View } from "components/styledComponents";
import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { StyleSheet } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { useDerivedValue } from "react-native-reanimated";
import { saveAnimalCrop } from "sharedHelpers/animalCropLog";
import { clampToCropPanLimits } from "sharedHelpers/cropPanTranslateLimits";
import type { GestureLock } from "sharedHelpers/gestureLock";
import type { ImageZoomTransform } from "sharedHelpers/imageZoomTransformToCrop";
import { imageZoomTransformToNormalizedCrop } from "sharedHelpers/imageZoomTransformToCrop";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { computeContainRect } from "sharedHelpers/normalizedCropTypes";
import { getTunable } from "sharedHelpers/tunableParams";
import useSubjectDetectionForUri from "sharedHelpers/useSubjectDetectionForUri";
import type { BrightnessGain } from "sharedHooks/useIdentifyPhotoBrightness";
import {
  EXPOSURE_SNAP_THRESHOLD,
  EXPOSURE_STOPS_DEFAULT,
  EXPOSURE_STOPS_MAX,
  EXPOSURE_STOPS_MIN,
} from "sharedHooks/useIdentifyPhotoBrightness";
import colors from "styles/tailwindColors";

// Zoom slider: exponential mapping so equal slider travel is equal zoom ratio.
// Slider position runs 0..1; scale runs minZoom..max as MIN * (MAX/MIN)^pos.
// minZoom defaults to MIN_ZOOM; the crop editor lowers it so the far left of
// the slider fits the whole photo inside the crop square.
export const MIN_ZOOM = 1;
// The most any photo with a zoom slider can be zoomed, by slider or pinch:
// the "Max photo zoom" setting, read each time so a change applies at once.
export const maxPhotoZoom = ( ) => getTunable( "maxPhotoInspectZoom" );
export const clampZoom = ( scale: number, minZoom = MIN_ZOOM ) => Math.min(
  maxPhotoZoom( ),
  Math.max( minZoom, scale ),
);
export const zoomPosToScale = ( pos: number, minZoom = MIN_ZOOM ) => (
  minZoom * ( maxPhotoZoom( ) / minZoom ) ** pos
);
const zoomScaleToPos = ( scale: number, minZoom: number, maxZoom: number ) => {
  "worklet";

  return Math.min(
    1,
    Math.max( 0, Math.log( scale / minZoom ) / Math.log( maxZoom / minZoom ) ),
  );
};

// Slider positions (0..1) this close to the zoom snap point snap to it.
const ZOOM_SNAP_THRESHOLD = 0.015;

const IDENTITY_TRANSFORM: ImageZoomTransform = {
  scale: 1, translateX: 0, translateY: 0, focalX: 0, focalY: 0,
};

const styles = StyleSheet.create( {
  image: { flex: 1 },
} );

// Convert a normalized subject-detection crop into an image-zoom transform that
// frames the subject within a square viewport.
const cropToZoomTransform = (
  crop: NormalizedCrop,
  viewportSize: number,
  imageWidth: number,
  imageHeight: number,
): ImageZoomTransform => {
  const contain = computeContainRect( viewportSize, viewportSize, imageWidth, imageHeight );
  if ( contain.width <= 0 || contain.height <= 0 ) return IDENTITY_TRANSFORM;
  const center = viewportSize / 2;
  const cx = contain.left + ( crop.x + crop.w / 2 ) * contain.width;
  const cy = contain.top + ( crop.y + crop.h / 2 ) * contain.height;
  const scale = clampZoom( Math.min(
    viewportSize / ( crop.w * contain.width ),
    viewportSize / ( crop.h * contain.height ),
  ) );
  return {
    scale,
    translateX: 0,
    translateY: 0,
    focalX: ( center - cx ) * scale,
    focalY: ( center - cy ) * scale,
  };
};

// Rescale the image while keeping whatever is currently at the viewport centre
// fixed there (rather than snapping back to the image centre). Derived directly
// from the current transform (not by round-tripping through a normalized crop),
// since the crop rectangle gets clamped to the image bounds whenever the view is
// letterboxed -- e.g. by aspect ratio, or by panning past the image edge --
// which would otherwise throw off the fixed point and make the image drift as
// the slider moves.
export const transformZoomedAroundCentre = (
  current: ImageZoomTransform,
  scale: number,
  centreX: number,
  centreY: number,
): ImageZoomTransform => {
  if ( current.scale <= 0 ) {
    return {
      scale, translateX: 0, translateY: 0, focalX: 0, focalY: 0,
    };
  }
  const totalTx = current.translateX + current.focalX;
  const totalTy = current.translateY + current.focalY;
  const localX = centreX - totalTx / current.scale;
  const localY = centreY - totalTy / current.scale;
  return {
    scale,
    translateX: 0,
    translateY: 0,
    focalX: ( centreX - localX ) * scale,
    focalY: ( centreY - localY ) * scale,
  };
};

export interface IdentifyPhotoHandle {
  applyZoom: ( scale: number ) => void;
  saveCrop: ( ) => void;
}

interface IdentifyPhotoProps {
  uri: string;
  displayUri?: string;
  size: number;
  brightness?: BrightnessGain;
  onSingleTap?: ( ) => void;
  onScaleChange: ( scale: number ) => void;
  onLoad?: ( ) => void;
  onError?: ( ) => void;
  testID?: string;
}

// A single subject-framed photo with one- or two-finger pan/zoom. The square
// view is the crop, so the photo pans and pinches the way the crop editor and
// the observation grid do: the square never leaves the photo. The framed
// viewport is saved to the crop log (which syncs to Firebase) whenever a
// gesture or slider zoom ends. `uri` keys subject detection and crop
// persistence; `displayUri`, if provided and different, is what's shown.
export const IdentifyPhoto = memo( forwardRef<IdentifyPhotoHandle, IdentifyPhotoProps>( ( {
  uri,
  displayUri,
  size,
  brightness,
  onSingleTap,
  onScaleChange,
  onLoad,
  onError,
  testID,
}, ref ) => {
  const imageRef = useRef<SharedZoomableImageRef | null>( null );
  const [loadedDims, setLoadedDims] = useState<{ width: number; height: number } | null>(
    null,
  );
  const appliedRef = useRef( false );
  const detection = useSubjectDetectionForUri( uri );
  const imageWidth = loadedDims?.width || detection?.imageWidth || 0;
  const imageHeight = loadedDims?.height || detection?.imageHeight || 0;
  const cropPanContext = useMemo( ( ) => (
    imageWidth > 0 && imageHeight > 0 && size > 0
      ? {
        imageWidth,
        imageHeight,
        viewportWidth: size,
        viewportHeight: size,
        cropSize: size,
      }
      : undefined
  ), [imageHeight, imageWidth, size] );
  const handleImageDimensionsChange = useCallback(
    ( dims: { width: number; height: number } ) => {
      setLoadedDims( prev => (
        prev?.width === dims.width && prev?.height === dims.height
          ? prev
          : dims
      ) );
    },
    [],
  );

  const saveCrop = useCallback( ( ) => {
    if ( !imageRef.current || !loadedDims ) return;
    const crop = imageZoomTransformToNormalizedCrop(
      loadedDims.width,
      loadedDims.height,
      size,
      size,
      size,
      imageRef.current.readTransform( ),
    );
    saveAnimalCrop( uri, crop );
  }, [loadedDims, size, uri] );

  const applyZoom = useCallback( ( scale: number ) => {
    const img = imageRef.current;
    if ( !img ) return;
    appliedRef.current = true;
    const zoomed = transformZoomedAroundCentre( img.readTransform( ), scale, size / 2, size / 2 );
    img.applyTransform( cropPanContext
      ? clampToCropPanLimits( cropPanContext, zoomed )
      : zoomed );
  }, [cropPanContext, size] );

  useImperativeHandle(
    ref,
    ( ) => ( { applyZoom, saveCrop } ),
    [applyZoom, saveCrop],
  );

  // Frame the detected (or previously logged) subject once detection resolves,
  // unless the user has already moved the image.
  useEffect( ( ) => {
    if ( appliedRef.current || !detection || !imageRef.current ) return;
    const framed = cropToZoomTransform(
      detection.crop,
      size,
      detection.imageWidth,
      detection.imageHeight,
    );
    // A subject near an edge is framed as close to centre as the photo allows,
    // as in the grid.
    imageRef.current.applyTransform( cropPanContext
      ? clampToCropPanLimits( cropPanContext, framed )
      : framed );
    appliedRef.current = true;
  }, [cropPanContext, detection, size] );

  const markMoved = useCallback( ( ) => { appliedRef.current = true; }, [] );

  return (
    <SharedZoomableImage
      ref={imageRef}
      uri={displayUri ?? uri}
      style={styles.image}
      brightness={brightness}
      minScale={MIN_ZOOM}
      maxScale={maxPhotoZoom( )}
      cropPanContext={cropPanContext}
      isSingleTapEnabled={!!onSingleTap}
      onSingleTap={onSingleTap}
      onScaleChange={onScaleChange}
      onInteractionStart={markMoved}
      onInteractionEnd={saveCrop}
      onImageDimensionsChange={handleImageDimensionsChange}
      onLoad={onLoad}
      onError={onError}
      testID={testID}
    />
  );
} ) );

IdentifyPhoto.displayName = "IdentifyPhoto";

interface BrightnessSliderProps {
  value: number;
  // Written on the UI thread while dragging; the photo's brightness follows it.
  liveValue: SharedValue<number>;
  onComplete: ( value: number ) => void;
  accessibilityLabel: string;
  minimumValue?: number;
  maximumValue?: number;
  iconColor?: string;
  disabled?: boolean;
  gestureLock?: GestureLock;
}

// The sun icon + exposure slider (in stops) used for every brightness control.
const BrightnessSlider = ( {
  value,
  liveValue,
  onComplete,
  accessibilityLabel,
  minimumValue = EXPOSURE_STOPS_MIN,
  maximumValue = EXPOSURE_STOPS_MAX,
  iconColor = colors.darkGray,
  disabled = false,
  gestureLock,
}: BrightnessSliderProps ) => (
  <View className="flex-row items-center">
    <INatIcon name="brightness" size={18} color={iconColor} />
    <FineSlider
      disabled={disabled}
      minimumValue={minimumValue}
      maximumValue={maximumValue}
      value={value}
      snapValue={EXPOSURE_STOPS_DEFAULT}
      snapThreshold={EXPOSURE_SNAP_THRESHOLD}
      liveValue={liveValue}
      onComplete={onComplete}
      accessibilityLabel={accessibilityLabel}
      gestureLock={gestureLock}
    />
  </View>
);

interface ZoomBrightnessSlidersProps {
  // The photo's zoom scale, which the zoom slider follows without the screen
  // re-rendering.
  liveZoomScale: SharedValue<number>;
  brightnessStops: number;
  exposureStopsMin: number;
  exposureStopsMax: number;
  onZoomChange: ( pos: number ) => void;
  onZoomComplete: ( ) => void;
  // The exposure in stops, written on the UI thread while the slider is dragged.
  brightnessLiveStops: SharedValue<number>;
  onBrightnessComplete: ( value: number ) => void;
  zoomAccessibilityLabel: string;
  brightnessAccessibilityLabel: string;
  iconColor?: string;
  // Zoom scale the zoom slider snaps to and marks with a tick, if in range.
  zoomSnapScale?: number;
  // Scale at the far left of the zoom slider (defaults to MIN_ZOOM).
  minZoom?: number;
  // Nothing to zoom or brighten (e.g. a sound-only observation), so the sliders
  // stay in the layout but don't respond.
  disabled?: boolean;
  // Shared with the photo's zoom gestures so a touch either drags a slider or
  // pinches the photo, never both.
  gestureLock?: GestureLock;
}

// The zoom + brightness sliders shown below a photo (not covering it).
export const ZoomBrightnessSliders = ( {
  liveZoomScale,
  brightnessStops,
  exposureStopsMin,
  exposureStopsMax,
  onZoomChange,
  onZoomComplete,
  brightnessLiveStops,
  onBrightnessComplete,
  zoomAccessibilityLabel,
  brightnessAccessibilityLabel,
  iconColor = colors.darkGray,
  zoomSnapScale,
  minZoom = MIN_ZOOM,
  disabled = false,
  gestureLock,
}: ZoomBrightnessSlidersProps ) => {
  const maxZoom = maxPhotoZoom( );
  const zoomPos = useDerivedValue(
    ( ) => zoomScaleToPos( liveZoomScale.get( ), minZoom, maxZoom ),
    [liveZoomScale, maxZoom, minZoom],
  );

  return (
    <View className="px-4 pt-1">
      <View className="flex-row items-center">
        <INatIcon name="magnifying-glass" size={18} color={iconColor} />
        <FineSlider
          disabled={disabled}
          value={zoomPos}
          snapValue={zoomSnapScale !== undefined
            && zoomSnapScale >= minZoom
            && zoomSnapScale <= maxZoom
            ? zoomScaleToPos( zoomSnapScale, minZoom, maxZoom )
            : undefined}
          snapThreshold={ZOOM_SNAP_THRESHOLD}
          onChange={onZoomChange}
          onComplete={onZoomComplete}
          accessibilityLabel={zoomAccessibilityLabel}
          gestureLock={gestureLock}
        />
      </View>
      <BrightnessSlider
        disabled={disabled}
        minimumValue={exposureStopsMin}
        maximumValue={exposureStopsMax}
        value={brightnessStops}
        liveValue={brightnessLiveStops}
        onComplete={onBrightnessComplete}
        accessibilityLabel={brightnessAccessibilityLabel}
        iconColor={iconColor}
        gestureLock={gestureLock}
      />
    </View>
  );
};
