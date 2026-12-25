import { useCallback, useRef } from "react";

import { DOUBLE_TAP_MAX_DELAY_MS } from "./constants";

// For a pressable wrapped around a zoomable photo whose tap toggles something:
// unlike useTapUnlessDoubleTap, the tap acts at once instead of waiting out the
// double-tap window, and a second tap within it toggles back, so a double-tap
// still only zooms. The second tap acts as it lands, since the zoom gesture can
// cancel its press before onPress. toggle must flip the current state, not the
// last rendered one. Wire both handlers to the pressable.
const useToggleTap = ( toggle: ( ( ) => void ) | undefined, zoomable: boolean ) => {
  const lastTapAt = useRef<number | null>( null );
  const isSecondTap = useRef( false );

  const onPressIn = useCallback( ( ) => {
    isSecondTap.current = zoomable
      && lastTapAt.current !== null
      && Date.now( ) - lastTapAt.current < DOUBLE_TAP_MAX_DELAY_MS;
    lastTapAt.current = null;
    if ( isSecondTap.current ) toggle?.( );
  }, [toggle, zoomable] );

  const onPress = useCallback( ( ) => {
    if ( isSecondTap.current ) {
      isSecondTap.current = false;
      return;
    }
    lastTapAt.current = Date.now( );
    toggle?.( );
  }, [toggle] );

  return { onPressIn, onPress };
};

export default useToggleTap;
