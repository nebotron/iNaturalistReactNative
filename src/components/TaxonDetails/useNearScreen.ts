import type { RefObject } from "react";
import { useCallback, useRef, useState } from "react";
import type { View } from "react-native";

// How far below the screen counts as near, in screens. The map on a taxon's page
// starts about half a screen below it, so one much larger would always be near
const MARGIN = 0.25;

interface Options {
  contentRef: RefObject<View | null>;
  getScrollY: ( ) => number;
  windowHeight: number;
}

// Whether a view in a scroll view's content is on screen or has nearly been
// scrolled to, for leaving out something costly until then. Stays true after.
// check is for whenever the scroll position or the layout changes
const useNearScreen = ( { contentRef, getScrollY, windowHeight }: Options ) => {
  const ref = useRef<View>( null );
  const [isNear, setIsNear] = useState( false );

  const check = useCallback( ( ) => {
    if ( isNear || !contentRef.current ) return;
    ref.current?.measureLayout( contentRef.current, ( _left, top ) => {
      if ( top <= getScrollY( ) + windowHeight * ( 1 + MARGIN ) ) setIsNear( true );
    } );
  }, [contentRef, getScrollY, isNear, windowHeight] );

  return { check, isNear, ref };
};

export default useNearScreen;
