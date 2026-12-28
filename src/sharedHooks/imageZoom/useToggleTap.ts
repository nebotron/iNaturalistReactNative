import { useCallback, useRef } from "react";

import { DOUBLE_TAP_MAX_DELAY_MS } from "./constants";

// For a pressable wrapped around a zoomable photo whose tap toggles something:
// unlike useTapUnlessDoubleTap, the tap acts at once instead of waiting out the
// double-tap window, and a second tap within it toggles back, so a double-tap
// still only zooms. The second touch acts once it proves to be a tap, never as
// it lands, since it may be the start of a scroll: either its press completes,
// or the zoom gesture, which can cancel that press, reports a double-tap.
// toggle must flip the current state, not the last rendered one. Wire
// onPressIn and onPress to the pressable and onDoubleTap to the zoom gesture.
const useToggleTap = ( toggle: ( ( ) => void ) | undefined, zoomable: boolean ) => {
  const lastTapAt = useRef<number | null>( null );
  // Null unless the latest touch followed a tap closely enough to be the
  // second of a double-tap
  const secondTap = useRef<"waiting" | "toggled" | null>( null );

  const onPressIn = useCallback( ( ) => {
    secondTap.current = zoomable
      && lastTapAt.current !== null
      && Date.now( ) - lastTapAt.current < DOUBLE_TAP_MAX_DELAY_MS
      ? "waiting"
      : null;
    lastTapAt.current = null;
  }, [zoomable] );

  const onDoubleTap = useCallback( ( ) => {
    if ( secondTap.current !== "waiting" ) return;
    secondTap.current = "toggled";
    toggle?.( );
  }, [toggle] );

  const onPress = useCallback( ( ) => {
    const second = secondTap.current;
    secondTap.current = null;
    if ( second === "toggled" ) return;
    if ( !second ) lastTapAt.current = Date.now( );
    toggle?.( );
  }, [toggle] );

  return { onPressIn, onPress, onDoubleTap };
};

export default useToggleTap;
