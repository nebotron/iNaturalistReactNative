import { useCallback, useEffect, useRef } from "react";

import { DOUBLE_TAP_MAX_DELAY_MS } from "./constants";

// For a pressable wrapped around a zoomable photo, whose own double-tap zooms
// it: a tap acts only once no second tap has followed within the double-tap
// window, and a double-tap does nothing but zoom. With defer false, a tap acts
// at once. Wire onPressIn to the pressable's onPressIn, and call tap( action )
// from its onPress.
const useTapUnlessDoubleTap = ( defer: boolean ) => {
  const pending = useRef<ReturnType<typeof setTimeout> | null>( null );
  const isSecondTap = useRef( false );

  useEffect( ( ) => ( ) => {
    if ( pending.current ) clearTimeout( pending.current );
  }, [] );

  const onPressIn = useCallback( ( ) => {
    isSecondTap.current = !!pending.current;
    if ( pending.current ) {
      clearTimeout( pending.current );
      pending.current = null;
    }
  }, [] );

  const tap = useCallback( ( action: ( ) => void ) => {
    if ( isSecondTap.current ) return;
    if ( !defer ) {
      action( );
      return;
    }
    pending.current = setTimeout( ( ) => {
      pending.current = null;
      action( );
    }, DOUBLE_TAP_MAX_DELAY_MS );
  }, [defer] );

  return { onPressIn, tap };
};

export default useTapUnlessDoubleTap;
