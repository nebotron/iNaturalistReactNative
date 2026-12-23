import { clampZoom, MIN_ZOOM, zoomPosToScale } from "components/MediaViewer/IdentifyPhoto";
import {
  useCallback, useEffect, useRef, useState,
} from "react";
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
  const [zoomScale, setZoomScale] = useState( MIN_ZOOM );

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
    setZoomScale( MIN_ZOOM );
  }, [brightnessKey, skipZoomReset] );

  // Keep the zoom slider in sync with pinch/double-tap/subject-framing zoom.
  const handleScaleChange = useCallback( ( scale: number ) => {
    setZoomScale( clampZoom( scale, minZoomRef.current ) );
    onScaleChangeRef.current?.( scale );
  }, [] );

  // Slider position 0..1 -> scale, driven back into the image.
  const handleZoomChange = useCallback( ( pos: number ) => {
    const scale = zoomPosToScale( pos, minZoomRef.current );
    setZoomScale( scale );
    applyZoomRef.current?.( scale );
  }, [] );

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
    zoomScale,
  };
};

export default useIdentifyPhotoControls;
