import {
  useCallback, useEffect, useRef, useState,
} from "react";
import type { DerivedValue, SharedValue } from "react-native-reanimated";
import { useDerivedValue, useSharedValue } from "react-native-reanimated";
import { getBrightness, saveBrightness } from "sharedHelpers/brightnessLog";

// Exposure slider in stops (EV); the gain applied to the image is 2^stops.
export const EXPOSURE_STOPS_MIN = -1;
export const EXPOSURE_STOPS_MAX = 4;
export const EXPOSURE_STOPS_DEFAULT = 0;
// Slider values this close to the default snap to it.
export const EXPOSURE_SNAP_THRESHOLD = 0.2;
const stopsToGain = ( stops: number ) => {
  "worklet";

  return 2 ** stops;
};
const gainToStops = ( gain: number ) => Math.min(
  EXPOSURE_STOPS_MAX,
  Math.max( EXPOSURE_STOPS_MIN, Math.log2( gain ) ),
);

// A photo's brightness gain: a fixed number, or a value the exposure slider
// drives on the UI thread while it's dragged.
export type BrightnessGain = number | DerivedValue<number>;

// Computes the display brightness for the current photo. The exposure slider
// starts at the neutral default; dragging it sets a manual adjustment for
// that photo. While dragging, the slider writes liveStops on the UI thread and
// the photo's brightness filter follows liveBrightness there too, so the
// screen doesn't re-render per frame; the value lands in React state on
// release.
const useIdentifyPhotoBrightness = (
  currentPhotoUrl?: string,
  // Starts the slider here rather than at the photo's previously-saved
  // brightness
  initialBrightness?: number | null,
) => {
  const [manualStops, setManualStops] = useState<number | null>( null );

  const brightnessStops = manualStops ?? EXPOSURE_STOPS_DEFAULT;
  const brightness = stopsToGain( brightnessStops );

  const liveStops: SharedValue<number> = useSharedValue( brightnessStops );
  const liveBrightness = useDerivedValue( ( ) => stopsToGain( liveStops.get( ) ) );
  useEffect( ( ) => {
    liveStops.set( brightnessStops );
  }, [brightnessStops, liveStops] );

  // Load any previously-saved brightness whenever the visible photo changes,
  // so saved adjustments round-trip; otherwise reset to the default.
  useEffect( ( ) => {
    const saved = initialBrightness ?? ( currentPhotoUrl
      ? getBrightness( currentPhotoUrl )
      : null );
    setManualStops( saved !== null
      ? gainToStops( saved )
      : null );
  }, [currentPhotoUrl, initialBrightness] );

  // Read when the slider is let go, so that the sliders aren't drawn again for
  // each photo
  const currentPhotoUrlRef = useRef( currentPhotoUrl );
  currentPhotoUrlRef.current = currentPhotoUrl;
  const handleBrightnessComplete = useCallback( ( value: number ) => {
    setManualStops( value );
    if ( currentPhotoUrlRef.current ) {
      saveBrightness( currentPhotoUrlRef.current, stopsToGain( value ) );
    }
  }, [] );

  return {
    brightness,
    brightnessStops,
    liveStops,
    liveBrightness,
    handleBrightnessComplete,
  };
};

export default useIdentifyPhotoBrightness;
