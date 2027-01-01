import type { RefObject } from "react";
import {
  useCallback,
  useEffect,
  useRef,
} from "react";
import type { LayoutRectangle, ScrollView } from "react-native";

// Scrolls to an activity item, and keeps it in place while the content above it
// loads and changes height, until stopScrollingToItem is called.
//
// The layout events for the item and the content above it can arrive in either
// order, and each only arrives again when that layout changes, so both are kept.
const useScrollToOffset = ( scrollViewRef: RefObject<ScrollView | null> ) => {
  const itemY = useRef<number | null>( null );
  const heightOfTopContent = useRef<number | null>( null );
  const stopped = useRef( false );
  const idleCallbackId = useRef<number | null>( null );

  const cancelScroll = useCallback( ( ) => {
    if ( idleCallbackId.current !== null ) {
      cancelIdleCallback( idleCallbackId.current );
      idleCallbackId.current = null;
    }
  }, [] );

  const scheduleScroll = useCallback( ( ) => {
    if ( stopped.current || itemY.current === null || heightOfTopContent.current === null ) {
      return;
    }
    cancelScroll( );
    const y = itemY.current + heightOfTopContent.current;
    idleCallbackId.current = requestIdleCallback( ( ) => {
      idleCallbackId.current = null;
      scrollViewRef.current?.scrollTo( { y, animated: true } );
    } );
  }, [cancelScroll, scrollViewRef] );

  const setOffsetToActivityItem = useCallback( ( layout: LayoutRectangle ) => {
    itemY.current = layout.y;
    scheduleScroll( );
  }, [scheduleScroll] );

  const setHeightOfContentAboveSection = useCallback( ( layout: LayoutRectangle ) => {
    heightOfTopContent.current = layout.height;
    scheduleScroll( );
  }, [scheduleScroll] );

  // For when the user touches the screen, so it doesn't move under them
  const stopScrollingToItem = useCallback( ( ) => {
    stopped.current = true;
    cancelScroll( );
  }, [cancelScroll] );

  useEffect( ( ) => cancelScroll, [cancelScroll] );

  return {
    setHeightOfContentAboveSection,
    setOffsetToActivityItem,
    stopScrollingToItem,
  };
};

export default useScrollToOffset;
