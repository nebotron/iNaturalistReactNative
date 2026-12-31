import { UPLOAD_MAX_DIMENSION } from "appConstants/limits";
import CustomImageZoom from "components/MediaViewer/CustomImageZoom";
import {
  MAX_PHOTO_ZOOM,
  MIN_ZOOM,
  transformZoomedAroundCentre,
  ZoomBrightnessSliders,
} from "components/MediaViewer/IdentifyPhoto";
import type { SharedZoomableImageRef } from "components/MediaViewer/SharedZoomableImage";
import type { PhotoBox } from "components/MediaViewer/ZoomedBox";
import { INatIconButton } from "components/SharedComponents";
import CachedImage from "components/SharedComponents/CachedImage";
import CropBackButton from "components/SharedComponents/ImageCrop/CropBackButton";
import { View } from "components/styledComponents";
import { useStackHost } from "navigation/StackHostContext";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ViewStyle } from "react-native";
import {
  ActivityIndicator,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  clampToCropPanLimits,
  computeCropMinScale,
} from "sharedHelpers/cropPanTranslateLimits";
import { imageZoomTransformToNormalizedCrop } from "sharedHelpers/imageZoomTransformToCrop";
import { log } from "sharedHelpers/logger";
import {
  normalizedCropToImageZoomTransform,
} from "sharedHelpers/normalizedCropToImageZoomTransform";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import {
  computeContainRect, isSameCrop, squareCropOfSide,
} from "sharedHelpers/normalizedCropTypes";
import { SNAP_SIDE_TOLERANCE_PX } from "sharedHelpers/pixelCropBounds";
import {
  EXPOSURE_STOPS_MAX,
  EXPOSURE_STOPS_MIN,
} from "sharedHooks/useIdentifyPhotoBrightness";
import useIdentifyPhotoControls from "sharedHooks/useIdentifyPhotoControls";
import useTranslation from "sharedHooks/useTranslation";
import colors from "styles/tailwindColors";

const logger = log.extend( "ImageCropView" );

const DIM_COLOR = "rgba(0, 0, 0, 0.55)";
const TOOLBAR_HEIGHT = 104;
const CROP_BUTTON_SIZE = 88;
const CROP_ICON_SIZE = 36;
// Two-finger panning is implemented as a pinch with a scale ratio that stays
// near 1, so ordinary hand tremor makes the live scale (and thus the cropped
// side length) drift by a few pixels even when the user isn't deliberately
// zooming. Right at the upload-size threshold that drift flips the warning
// border on and off. Use hysteresis instead of a single-sample comparison so
// crossing the threshold briefly during a gesture doesn't flicker the
// indicator.
//
// A crop within SNAP_SIDE_TOLERANCE_PX of the upload size is written at
// exactly the upload size (see pixelCropFromNormalizedCrop), so it is only
// downsized beyond that. The warning comes on past it and goes off a few
// pixels inside it, so the slider tick (exactly the upload size) is never
// flagged, whichever direction it was approached from.
const DOWNSIZE_THRESHOLD_PX = UPLOAD_MAX_DIMENSION + SNAP_SIDE_TOLERANCE_PX;
const DOWNSIZE_HYSTERESIS_PX = SNAP_SIDE_TOLERANCE_PX / 2;
// How long to wait before showing the loading spinner. With the next photo
// preloaded and decoded ahead of time (see warmUris), advancing a bulk crop
// waits a frame or two for the new image to paint -- just long enough to flash
// a spinner on and off, which reads as jank rather than as loading. Only a load
// that really is slow gets one.
const SPINNER_DELAY_MS = 150;
const isDownsized = ( sizePx: number, wasDownsized: boolean ) => ( wasDownsized
  ? sizePx > DOWNSIZE_THRESHOLD_PX - DOWNSIZE_HYSTERESIS_PX
  : sizePx > DOWNSIZE_THRESHOLD_PX );

const styles = StyleSheet.create( {
  acceptBox: {
    borderWidth: 2,
  },
  confirmSlot: {
    alignItems: "center",
    height: CROP_BUTTON_SIZE,
    justifyContent: "center",
    width: CROP_BUTTON_SIZE,
  },
  dim: {
    backgroundColor: DIM_COLOR,
    position: "absolute",
  },
  frame: {
    borderColor: colors.white,
    borderWidth: 1,
    position: "absolute",
  },
  hidden: {
    opacity: 0,
  },
  toolbar: {
    minHeight: TOOLBAR_HEIGHT,
  },
  zoomLayer: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
} );

interface ImageCropLabels {
  confirm: string;
  delete?: string;
  instructions: string;
}

interface Props {
  sourceUri: string;
  imageWidth: number;
  imageHeight: number;
  initialCrop?: NormalizedCrop | null;
  labels: ImageCropLabels;
  // Key under which the exposure slider reads/writes the brightness log, so a
  // re-crop starts from the brightness last applied to this photo.
  brightnessLogKey?: string | null;
  // Where the exposure slider starts instead of the brightness log's value.
  initialBrightness?: number | null;
  // Local file URIs of the photos coming up next in a bulk crop. They are
  // mounted invisibly the same way the real image is, so they are decoded into
  // the image cache while the user is still cropping the current photo. Having
  // the file on disk (what the preload cache holds) isn't enough on its own:
  // decoding a full-size photo is what the spinner between photos is waiting
  // on, and that only happens once an image view asks for it.
  warmUris?: string[];
  // How long this photo's file took to decode and paint, reported once it has.
  // Part of what a bulk crop waits on between photos, and the only part that
  // happens after the editor already has everything it needs.
  onDecoded?: ( ms: number ) => void;
  // brightness is the exposure gain to bake into the cropped file.
  // uploadSized: the crop is still the size the upload-size button made it, so
  // its size says nothing about the subject's.
  onConfirm: (
    crop: NormalizedCrop,
    brightness: number,
    uploadSized: boolean,
  ) => void | Promise<void>;
  onCropChange?: ( crop: NormalizedCrop ) => void;
  onDelete?: () => void;
  onBack?: () => void;
  // Leaves out the button that snaps the crop to the upload size, where the
  // crop isn't for an upload
  hideUploadSize?: boolean;
  // Outlined on the photo
  boxes?: PhotoBox[];
  // Adds a button, outlined in its box's color, that takes that box instead of
  // what's framed
  acceptBox?: { color: string; label: string; onPress: ( ) => void };
}

const ImageCropView = ( {
  sourceUri,
  imageWidth,
  imageHeight,
  initialCrop,
  labels,
  brightnessLogKey,
  initialBrightness,
  warmUris,
  onDecoded,
  onConfirm,
  onCropChange,
  onDelete,
  onBack,
  hideUploadSize = false,
  boxes,
  acceptBox,
}: Props ) => {
  const { t } = useTranslation( );
  const insets = useSafeAreaInsets( );
  const { hasBottomTabBar } = useStackHost( );
  const { width: windowWidth } = useWindowDimensions( );
  const zoomRef = useRef<SharedZoomableImageRef>( null );
  // One touch either pinches/pans the photo or drags a slider, never both.
  const gestureLock = useSharedValue( 0 );
  // The crop the upload-size button last made, and of which photo
  const uploadSizeCrop = useRef<{ sourceUri: string; crop: NormalizedCrop } | null>( null );
  const appliedInitialCropKey = useRef<string | null>( null );
  const [cropAreaHeight, setCropAreaHeight] = useState( 0 );
  const [saving, setSaving] = useState( false );
  const [willBeDownsized, setWillBeDownsized] = useState( false );

  // The underlying <Image> keeps painting the previous photo's pixels until the
  // new file decodes, while the new photo's crop transform is applied right
  // away -- so advancing a bulk crop would otherwise show the old photo framed
  // in the wrong position. Track which uri has actually loaded and keep the
  // zoom layer invisible (but mounted, so layout and the transform still apply)
  // until then, showing a spinner instead. onError counts as loaded so a photo
  // that can't be decoded doesn't spin forever.
  const [loadedUri, setLoadedUri] = useState<string | null>( null );
  const imageReady = loadedUri === sourceUri;
  // When this photo became the one to draw, so the decode it then waits on can
  // be reported separately from the load that preceded it.
  const shownAt = useRef( { uri: "", at: 0 } );
  if ( shownAt.current.uri !== sourceUri ) {
    shownAt.current = { uri: sourceUri, at: Date.now( ) };
  }
  const handleImageLoad = useCallback( ( ) => {
    setLoadedUri( sourceUri );
    onDecoded?.( Date.now( ) - shownAt.current.at );
  }, [onDecoded, sourceUri] );
  // Counted as loaded so it doesn't spin forever, but what's left on screen is
  // the black backdrop, so say which file it was.
  const handleImageError = useCallback( ( ) => {
    logger.errorWithExtra( "crop_image_draw_failed", { source: sourceUri } );
    handleImageLoad( );
  }, [handleImageLoad, sourceUri] );

  // Which photo has been loading long enough to deserve a spinner. Recorded per
  // uri rather than as a flag so advancing to the next photo starts the delay
  // over without an effect having to clear it.
  const [slowUri, setSlowUri] = useState<string | null>( null );
  useEffect( ( ) => {
    if ( imageReady ) {
      return ( ) => {};
    }
    const timer = setTimeout( ( ) => setSlowUri( sourceUri ), SPINNER_DELAY_MS );
    return ( ) => clearTimeout( timer );
  }, [imageReady, sourceUri] );
  const spinnerShown = !imageReady && slowUri === sourceUri;

  const boxSize = useMemo( ( ) => {
    // Full screen width, capped by the available crop area height.
    const maxSide = Math.min( windowWidth, cropAreaHeight );
    if ( maxSide <= 0 ) {
      return 0;
    }
    return maxSide;
  }, [cropAreaHeight, windowWidth] );

  const boxLeft = ( windowWidth - boxSize ) / 2;
  const boxTop = ( cropAreaHeight - boxSize ) / 2;

  // The cropped side length in image pixels is purely a function of zoom
  // scale -- the box is centered and square in screen space, so panning
  // (translation) can never change it. Deriving it from scale alone, rather
  // than from the crop's x/y/w/h (which round-trips through the pan position),
  // guarantees panning can't perturb the downsize check.
  const cropSidePxFromScale = useCallback( ( scale: number ) => {
    if ( boxSize <= 0 || cropAreaHeight <= 0 || scale <= 0 ) {
      return 0;
    }
    const contain = computeContainRect( windowWidth, cropAreaHeight, imageWidth, imageHeight );
    if ( contain.width <= 0 || contain.height <= 0 ) {
      return 0;
    }
    return Math.max(
      ( boxSize * imageWidth ) / ( scale * contain.width ),
      ( boxSize * imageHeight ) / ( scale * contain.height ),
    );
  }, [boxSize, cropAreaHeight, imageHeight, imageWidth, windowWidth] );

  const updateDownsizeStatus = useCallback( ( ) => {
    if ( !zoomRef.current || boxSize <= 0 || cropAreaHeight <= 0 ) {
      return;
    }
    const transform = zoomRef.current.readTransform( );
    const crop = imageZoomTransformToNormalizedCrop(
      imageWidth,
      imageHeight,
      windowWidth,
      cropAreaHeight,
      boxSize,
      transform,
    );
    const sizePx = cropSidePxFromScale( transform.scale );
    setWillBeDownsized( prev => isDownsized( sizePx, prev ) );
    onCropChange?.( crop );
  }, [
    boxSize,
    cropAreaHeight,
    cropSidePxFromScale,
    imageHeight,
    imageWidth,
    onCropChange,
    windowWidth,
  ] );

  // Recompute the downsize warning on every scale change, whatever its source
  // (slider, pinch, double-tap, initial framing).
  const updateDownsizeWarning = useCallback( ( scale: number ) => {
    const sizePx = cropSidePxFromScale( scale );
    if ( sizePx <= 0 ) {
      return;
    }
    setWillBeDownsized( prev => isDownsized( sizePx, prev ) );
  }, [cropSidePxFromScale] );

  const cropPanContext = useMemo( ( ) => (
    boxSize <= 0 || cropAreaHeight <= 0
      ? undefined
      : {
        imageWidth,
        imageHeight,
        viewportWidth: windowWidth,
        viewportHeight: cropAreaHeight,
        cropSize: boxSize,
      }
  ), [boxSize, cropAreaHeight, imageHeight, imageWidth, windowWidth] );

  // The far left of the zoom slider is the scale at which the photo's longer
  // side spans the crop square, so the whole photo sits inside it -- the same
  // floor pinching out stops at.
  const minZoom = useMemo( ( ) => {
    const cropMin = cropPanContext
      ? computeCropMinScale( cropPanContext )
      : 0;
    return cropMin > 0
      ? Math.min( MIN_ZOOM, cropMin )
      : MIN_ZOOM;
  }, [cropPanContext] );

  // The scale at which the crop is exactly the upload size, marked on the zoom
  // slider. A photo no larger than that has nothing to mark: no crop of it is
  // downsized.
  const uploadSizeScale = Math.max( imageWidth, imageHeight ) > UPLOAD_MAX_DIMENSION
    ? cropSidePxFromScale( 1 ) / UPLOAD_MAX_DIMENSION
    : undefined;

  // Rescale the image while keeping whatever sits at the crop-box centre (the
  // viewport centre) fixed there, rather than snapping back to the image
  // centre. Mirrors the identify screen's slider zoom. Then keep the crop
  // square within the photo the way panning does, so zooming out recentres
  // the photo instead of leaving part of it outside the square.
  const applyZoom = useCallback( ( scale: number ) => {
    const img = zoomRef.current;
    if ( !img || windowWidth <= 0 || cropAreaHeight <= 0 ) {
      return;
    }
    const zoomed = transformZoomedAroundCentre(
      img.readTransform( ),
      scale,
      windowWidth / 2,
      cropAreaHeight / 2,
    );
    if ( !cropPanContext ) {
      img.applyTransform( zoomed );
      return;
    }
    img.applyTransform( clampToCropPanLimits( cropPanContext, zoomed ) );
  }, [cropAreaHeight, cropPanContext, windowWidth] );

  // Zoom slider plus exposure. Brightness drives the preview live, is
  // recorded to the brightness log on release, and is baked into the cropped
  // file on confirm. Zoom
  // never resets on a new photo here — the initialCrop effect below frames each
  // one, and snapping the slider to MIN_ZOOM first would show the wrong value.
  const {
    brightness,
    brightnessStops,
    liveStops,
    liveBrightness,
    handleBrightnessComplete,
    handleScaleChange: syncZoomSlider,
    handleZoomChange,
    liveZoomScale,
  } = useIdentifyPhotoControls( {
    brightnessKey: brightnessLogKey ?? undefined,
    initialBrightness,
    applyZoom,
    onScaleChange: updateDownsizeWarning,
    skipZoomReset: true,
    minZoom,
  } );

  useEffect( ( ) => {
    if (
      !initialCrop
      || boxSize <= 0
      || cropAreaHeight <= 0
      || !zoomRef.current
    ) {
      return;
    }

    const cropKey = `${sourceUri}:${initialCrop.x}:${initialCrop.y}:${initialCrop.w}`
      + `:${initialCrop.h}:${boxSize}`;
    if ( appliedInitialCropKey.current === cropKey ) {
      return;
    }

    const transform = normalizedCropToImageZoomTransform(
      imageWidth,
      imageHeight,
      windowWidth,
      cropAreaHeight,
      boxSize,
      initialCrop,
    );
    zoomRef.current.applyTransform( transform );
    appliedInitialCropKey.current = cropKey;
    // Read directly from crop; applyTransform (a worklet) may not have propagated to JS yet.
    const initialSizePx = Math.max( initialCrop.w * imageWidth, initialCrop.h * imageHeight );
    setWillBeDownsized( prev => isDownsized( initialSizePx, prev ) );
  }, [
    boxSize,
    cropAreaHeight,
    imageHeight,
    imageWidth,
    initialCrop,
    sourceUri,
    windowWidth,
  ] );

  // When there is no initialCrop the image auto-resets to scale=1. Compute the
  // downsize status for that default view once the layout is ready.
  useEffect( ( ) => {
    if ( initialCrop || boxSize <= 0 || cropAreaHeight <= 0 ) {
      return;
    }
    updateDownsizeStatus( );
  }, [boxSize, cropAreaHeight, initialCrop, updateDownsizeStatus] );

  const handleSetUploadSize = useCallback( ( ) => {
    if ( !zoomRef.current || boxSize <= 0 || cropAreaHeight <= 0 ) {
      return;
    }
    const currentTransform = zoomRef.current.readTransform( );
    const currentCrop = imageZoomTransformToNormalizedCrop(
      imageWidth,
      imageHeight,
      windowWidth,
      cropAreaHeight,
      boxSize,
      currentTransform,
    );
    // Tapping again while the crop is already at the upload size toggles to
    // the largest square the image allows (its shorter side); tapping once
    // more comes back to the upload size.
    const shorterSide = Math.min( imageWidth, imageHeight );
    const currentSide = cropSidePxFromScale( currentTransform.scale );
    const atUploadSize = Math.abs( currentSide - UPLOAD_MAX_DIMENSION ) <= SNAP_SIDE_TOLERANCE_PX;
    const targetSide = atUploadSize && shorterSide > DOWNSIZE_THRESHOLD_PX
      ? shorterSide
      : UPLOAD_MAX_DIMENSION;
    const crop = squareCropOfSide( imageWidth, imageHeight, targetSide, currentCrop );
    uploadSizeCrop.current = { sourceUri, crop };
    const transform = normalizedCropToImageZoomTransform(
      imageWidth,
      imageHeight,
      windowWidth,
      cropAreaHeight,
      boxSize,
      crop,
    );
    zoomRef.current.applyTransform( transform );
    // Set the warning from the target side directly instead of reading the
    // transform back -- that read can run before the just-applied worklet
    // update reaches JS, and would otherwise fall inside the hysteresis band
    // and stay stuck on if the crop was already oversized before this snap.
    // An upload-size snap is never downsized; a full-shorter-side one is
    // whenever it is past the threshold (which is the only time it is chosen).
    setWillBeDownsized( targetSide > DOWNSIZE_THRESHOLD_PX );
    onCropChange?.( crop );
  }, [
    boxSize,
    cropAreaHeight,
    cropSidePxFromScale,
    imageHeight,
    imageWidth,
    onCropChange,
    sourceUri,
    windowWidth,
  ] );

  const handleConfirm = useCallback( async ( ) => {
    if ( saving || !zoomRef.current || boxSize <= 0 || cropAreaHeight <= 0 ) {
      return;
    }
    setSaving( true );
    try {
      const transform = zoomRef.current.readTransform( );
      const crop = imageZoomTransformToNormalizedCrop(
        imageWidth,
        imageHeight,
        windowWidth,
        cropAreaHeight,
        boxSize,
        transform,
      );
      const sized = uploadSizeCrop.current;
      // Moved, it's still that size
      const uploadSized = sized?.sourceUri === sourceUri
        && isSameCrop( { ...crop, x: 0, y: 0 }, { ...sized.crop, x: 0, y: 0 } );
      await onConfirm( crop, brightness, uploadSized );
    } finally {
      setSaving( false );
    }
  }, [
    boxSize,
    brightness,
    cropAreaHeight,
    imageHeight,
    imageWidth,
    onConfirm,
    saving,
    sourceUri,
    windowWidth,
  ] );

  // Padding for the shared bottom control panel (sliders + buttons). The panel
  // clears the home indicator itself so the sliders and buttons are never
  // pushed under the safe area -- unless the bottom tab bar is below it, which
  // clears the safe area itself.
  const bottomPanelStyle = useMemo(
    ( ) => ( {
      paddingBottom: hasBottomTabBar
        ? 0
        : insets.bottom,
    } ),
    [hasBottomTabBar, insets.bottom],
  );

  const dimTopStyle = useMemo( ( ): ViewStyle => ( {
    top: 0,
    left: 0,
    width: windowWidth,
    height: boxTop,
  } ), [boxTop, windowWidth] );

  const dimBottomStyle = useMemo( ( ): ViewStyle => ( {
    top: boxTop + boxSize,
    left: 0,
    width: windowWidth,
    height: Math.max( 0, cropAreaHeight - boxTop - boxSize ),
  } ), [boxSize, boxTop, cropAreaHeight, windowWidth] );

  const dimLeftStyle = useMemo( ( ): ViewStyle => ( {
    top: boxTop,
    left: 0,
    width: boxLeft,
    height: boxSize,
  } ), [boxLeft, boxSize, boxTop] );

  const dimRightStyle = useMemo( ( ): ViewStyle => ( {
    top: boxTop,
    left: boxLeft + boxSize,
    width: Math.max( 0, windowWidth - boxLeft - boxSize ),
    height: boxSize,
  } ), [boxLeft, boxSize, boxTop, windowWidth] );

  const frameStyle = useMemo( ( ): ViewStyle => ( {
    left: boxLeft,
    top: boxTop,
    width: boxSize,
    height: boxSize,
  } ), [boxLeft, boxSize, boxTop] );

  return (
    <View className="flex-1 bg-black">
      <View
        className="flex-1 overflow-hidden"
        onLayout={event => {
          setCropAreaHeight( event.nativeEvent.layout.height );
        }}
      >
        {/* Rendered under everything else, invisible and untouchable: these
            exist only to make React Native decode the next photos. */}
        {cropAreaHeight > 0 && warmUris?.map( warmUri => (
          <View key={warmUri} pointerEvents="none" style={[styles.zoomLayer, styles.hidden]}>
            <CachedImage
              className="w-full h-full"
              fullResolution
              resizeMode="contain"
              source={{ uri: warmUri }}
            />
          </View>
        ) )}

        {cropAreaHeight > 0 && (
          <View style={[styles.zoomLayer, !imageReady && styles.hidden]}>
            <CustomImageZoom
              uri={sourceUri}
              resetKey={sourceUri}
              width={windowWidth}
              height={cropAreaHeight}
              zoomRef={zoomRef}
              autoReset={!initialCrop}
              cropPanContext={cropPanContext}
              maxScale={MAX_PHOTO_ZOOM}
              brightness={liveBrightness}
              // DESIGN REQUIREMENT: the cropper always shows the photo at full
              // resolution -- the plain image and the brightened preview alike
              // -- so the user can see the subject clearly while framing it.
              // Never draw a downsampled or display-sized decode here, not even
              // to load faster or save memory; find another way to speed up.
              // sourceUri is already full size (DISPLAY_MAX_PIXEL in
              // prepareCropSource.ts), so don't pass maxPixelSize or detail.
              fullResolution
              boxes={boxes}
              testID={`ImageCropView.${sourceUri}`}
              onInteractionEnd={updateDownsizeStatus}
              onLoad={handleImageLoad}
              onError={handleImageError}
              onScaleChange={syncZoomSlider}
              gestureLock={gestureLock}
            />
          </View>
        )}

        {spinnerShown && (
          <View style={styles.zoomLayer} className="items-center justify-center">
            <ActivityIndicator color={colors.white} />
          </View>
        )}

        {imageReady && boxSize > 0 && (
          <>
            <View pointerEvents="none" style={[styles.dim, dimTopStyle]} />
            <View pointerEvents="none" style={[styles.dim, dimBottomStyle]} />
            <View pointerEvents="none" style={[styles.dim, dimLeftStyle]} />
            <View pointerEvents="none" style={[styles.dim, dimRightStyle]} />
            <View
              pointerEvents="none"
              style={[
                styles.frame,
                frameStyle,
                willBeDownsized && { borderColor: colors.warningYellow },
              ]}
            />
          </>
        )}

        {onBack && <CropBackButton onPress={onBack} />}
      </View>

      {/* Single bottom control panel: the zoom + brightness sliders sit
          directly above the button row inside one opaque container, so the
          buttons can never overlap or hide the (lower) brightness slider. */}
      <View className="bg-[#1c1c1c] pt-1" style={bottomPanelStyle}>
        <ZoomBrightnessSliders
          liveZoomScale={liveZoomScale}
          brightnessStops={brightnessStops}
          exposureStopsMin={EXPOSURE_STOPS_MIN}
          exposureStopsMax={EXPOSURE_STOPS_MAX}
          onZoomChange={handleZoomChange}
          onZoomComplete={updateDownsizeStatus}
          brightnessLiveStops={liveStops}
          onBrightnessComplete={handleBrightnessComplete}
          zoomAccessibilityLabel={t( "Adjust-zoom" )}
          brightnessAccessibilityLabel={t( "Adjust-brightness" )}
          iconColor={colors.white}
          zoomSnapScale={uploadSizeScale}
          minZoom={minZoom}
          gestureLock={gestureLock}
        />

        <View
          className="mt-12 flex-row items-center justify-center gap-4 px-10"
          style={styles.toolbar}
        >
          {onDelete && labels.delete
            ? (
              <INatIconButton
                icon="trash-outline"
                accessibilityLabel={labels.delete}
                color={colors.warningRed}
                height={CROP_BUTTON_SIZE}
                width={CROP_BUTTON_SIZE}
                size={CROP_ICON_SIZE}
                onPress={onDelete}
                disabled={saving}
              />
            )
            : <View style={styles.confirmSlot} />}
          {!hideUploadSize && (
            <INatIconButton
              icon="crop"
              accessibilityLabel={t( "Crop-to-size-by-size", { size: UPLOAD_MAX_DIMENSION } )}
              color={colors.inatGreen}
              height={CROP_BUTTON_SIZE}
              width={CROP_BUTTON_SIZE}
              size={CROP_ICON_SIZE}
              onPress={handleSetUploadSize}
              disabled={saving}
            />
          )}
          {acceptBox && (
            <INatIconButton
              icon="checkmark"
              accessibilityLabel={acceptBox.label}
              color={acceptBox.color}
              height={CROP_BUTTON_SIZE}
              width={CROP_BUTTON_SIZE}
              size={CROP_ICON_SIZE}
              style={{ ...styles.acceptBox, borderColor: acceptBox.color }}
              onPress={acceptBox.onPress}
              disabled={saving}
            />
          )}
          {saving
            ? (
              <View style={styles.confirmSlot}>
                <ActivityIndicator color={colors.inatGreen} />
              </View>
            )
            : (
              <INatIconButton
                icon="checkmark"
                accessibilityLabel={labels.confirm}
                // White like the frame, next to a button in its box's color
                color={acceptBox
                  ? colors.white
                  : colors.inatGreen}
                height={CROP_BUTTON_SIZE}
                width={CROP_BUTTON_SIZE}
                size={CROP_ICON_SIZE}
                onPress={handleConfirm}
              />
            )}
        </View>
      </View>
    </View>
  );
};

export default ImageCropView;
