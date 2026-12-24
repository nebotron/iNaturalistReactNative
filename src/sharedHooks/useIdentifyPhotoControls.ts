import { clampZoom, MIN_ZOOM, zoomPosToScale } from "components/MediaViewer/IdentifyPhoto";
import { useCallback, useEffect, useRef } from "react";
import type { SharedValue } from "react-native-reanimated";
import { useSharedValue } from "react-native-reanimated";
import useIdentifyPhotoBrightness from "sharedHooks/useIdentifyPhotoBrightness";

interface Options {
  // Identifies the photo for the brightness log: its remote url on the identify
  // screens, an upload-scoped key in the crop editor. Brightness loads and
  // saves against this, so it also decides when the exposure slider resets.
  brightnessKey?: string;
  // Where the exposure slider starts instead of the brightness log's value.
  initialBrightness?: number | null;
  // Rescales the image. The identify screens hand this to IdentifyPhoto; the
  // crop editor rescales around the crop box instead, which is why this is a
  // callback rather than a ref to one particular component.
  applyZoom?: ( scale: number ) => void;
  // Extra work on every scale change, whatever its source (slider, pinch,
  // double-tap, initial framing) — the crop editor recomputes its downsize
  // warning here.
  onScaleChange?: ( scale: number ) => void;
  // Zoom snaps back to MIN_ZOOM whenever brightnessKey changes. Screens that
  // frame each new photo themselves (the crop editor applies a stored crop)
  // opt out, so the slider is never briefly wrong before that framing lands.
  skipZoomReset?: boolean;
  // Scale at the far left of the zoom slider (defaults to MIN_ZOOM).
  minZoom?: number;
}

// The zoom-slider and exposure-slider wiring shared by the identify screens and
// the crop editor: the slider tracks pinch/double-tap/programmatic zoom, and
// brightness rounds through useIdentifyPhotoBrightness.
const useIdentifyPhotoControls = ( {
  brightnessKey,
  initialBrightness,
  applyZoom,
  onScaleChange,
  skipZoomReset = false,
  minZoom = MIN_ZOOM,
}: Options = {} ) => {
  // A shared value, which the slider follows on the UI thread, rather than
  // state: as state, each step of a pinch or drag re-rendered the whole screen
  // (about 40 renders per photo cropped)
  const liveZoomScale: SharedValue<number> = useSharedValue( MIN_ZOOM );

  const {
    brightness, brightnessStops, liveStops, liveBrightness, handleBrightnessComplete,
  } = useIdentifyPhotoBrightness( brightnessKey, initialBrightness );

  // Held in refs so callers can pass inline closures without the returned
  // handlers changing identity on every render.
  const applyZoomRef = useRef( applyZoom );
  applyZoomRef.current = applyZoom;
  const onScaleChangeRef = useRef( onScaleChange );
  onScaleChangeRef.current = onScaleChange;
  const minZoomRef = useRef( minZoom );
  minZoomRef.current = minZoom;

  useEffect( ( ) => {
    if ( skipZoomReset ) return;
    liveZoomScale.set( MIN_ZOOM );
  }, [brightnessKey, liveZoomScale, skipZoomReset] );

  // Keep the zoom slider in sync with pinch/double-tap/subject-framing zoom.
  const handleScaleChange = useCallback( ( scale: number ) => {
    liveZoomScale.set( clampZoom( scale, minZoomRef.current ) );
    onScaleChangeRef.current?.( scale );
  }, [liveZoomScale] );

  // Slider position 0..1 -> scale, driven back into the image.
  const handleZoomChange = useCallback( ( pos: number ) => {
    const scale = zoomPosToScale( pos, minZoomRef.current );
    liveZoomScale.set( scale );
    applyZoomRef.current?.( scale );
  }, [liveZoomScale] );

  return {
    brightness,
    brightnessStops,
    // The exposure slider drives these on the UI thread while dragged: hand
    // liveStops to the slider and liveBrightness to the photo.
    liveStops,
    liveBrightness,
    handleBrightnessComplete,
    handleScaleChange,
    handleZoomChange,
    liveZoomScale,
  };
};

export default useIdentifyPhotoControls;
