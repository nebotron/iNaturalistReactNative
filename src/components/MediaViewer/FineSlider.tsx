/* global requestAnimationFrame, cancelAnimationFrame */
import { View } from "components/styledComponents";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { GestureLock } from "sharedHelpers/gestureLock";
import {
  claimGestureLock,
  releaseGestureLock,
  useGestureLockOwner,
} from "sharedHelpers/gestureLock";
import usePreventSwipeBack from "sharedHooks/usePreventSwipeBack";
import colors from "styles/tailwindColors";

const THUMB_SIZE = 20;
const TRACK_HEIGHT = 4;
const ROW_HEIGHT = 36;
const TICK_HEIGHT = 12;
const TICK_WIDTH = 2;
// A drag that starts on the snap value leaves it after this share of
// snapThreshold: enough that a stray touch doesn't move it, without a stretch
// of travel that does nothing.
const SNAP_ESCAPE_SHARE = 0.2;
// How long a followed value has to rest before screen readers are given it
const SETTLE_MS = 250;

const clamp01 = ( value: number ) => {
  "worklet";

  return Math.min( 1, Math.max( 0, value ) );
};

const styles = StyleSheet.create( {
  filled: {
    backgroundColor: colors.inatGreen,
    borderRadius: TRACK_HEIGHT / 2,
    height: TRACK_HEIGHT,
    // Lies just off the left of the track, which clips it, and is moved over it
    left: "-100%",
    position: "absolute",
    width: "100%",
  },
  row: {
    flex: 1,
    height: ROW_HEIGHT,
    justifyContent: "center",
    marginLeft: 8,
    paddingHorizontal: THUMB_SIZE / 2,
  },
  tick: {
    backgroundColor: colors.white,
    height: TICK_HEIGHT,
    position: "absolute",
    top: ( ROW_HEIGHT - TICK_HEIGHT ) / 2,
    width: TICK_WIDTH,
  },
  thumb: {
    backgroundColor: colors.inatGreen,
    borderRadius: THUMB_SIZE / 2,
    height: THUMB_SIZE,
    left: 0,
    position: "absolute",
    top: ( ROW_HEIGHT - THUMB_SIZE ) / 2,
    width: THUMB_SIZE,
  },
  track: {
    backgroundColor: colors.lightGray,
    borderRadius: TRACK_HEIGHT / 2,
    height: TRACK_HEIGHT,
    justifyContent: "center",
    overflow: "hidden",
  },
} );

interface Props {
  // Current value, within minimumValue..maximumValue. A shared value is
  // followed on the UI thread, so one that changes every frame (the zoom of a
  // photo being pinched) doesn't re-render the host screen.
  value: number | SharedValue<number>;
  // Called at most once a frame while dragging. Leave it out when liveValue
  // carries the drag, so the host screen doesn't re-render per frame.
  onChange?: ( value: number ) => void;
  // Written on the UI thread on every drag step, for views that follow the
  // slider without going through JS (the exposure slider's photo).
  liveValue?: SharedValue<number>;
  onComplete: ( value: number ) => void;
  accessibilityLabel: string;
  disabled?: boolean;
  minimumValue?: number;
  maximumValue?: number;
  // Values within snapThreshold of snapValue snap to it, marked with a tick.
  snapValue?: number;
  snapThreshold?: number;
  // Shared with other gestures on the screen so a touch drives only one of
  // them: while another holds it, this slider ignores drags.
  gestureLock?: GestureLock;
}

// A drag-only slider: the thumb moves by the finger's horizontal travel from
// wherever the drag starts, and tapping never changes the value.
//
// The drag runs on the UI thread so the thumb keeps up with the finger even
// while the JS thread is busy. liveValue follows it there too. onChange makes
// the host screen re-render, so it is called at most once a frame, with the
// latest value: touch events that arrive while a render is still running are
// merged instead of queuing a backlog of renders.
const FineSlider = ( {
  value,
  onChange,
  liveValue,
  onComplete,
  accessibilityLabel,
  disabled = false,
  minimumValue = 0,
  maximumValue = 1,
  snapValue,
  snapThreshold = 0,
  gestureLock,
}: Props ) => {
  usePreventSwipeBack( !disabled );
  const [trackWidth, setTrackWidth] = useState( 0 );

  // The thumb is tracked as a 0..1 position along the track and converted to
  // the caller's value range only at the edges.
  const range = maximumValue - minimumValue;
  const toPos = useCallback( ( val: number ) => {
    "worklet";

    return clamp01( range === 0
      ? 0
      : ( val - minimumValue ) / range );
  }, [minimumValue, range] );
  const inSnapZone = useCallback( ( position: number, threshold: number ) => {
    "worklet";

    return snapValue !== undefined
      && Math.abs( minimumValue + position * range - snapValue ) < threshold;
  }, [minimumValue, range, snapValue] );
  // rawPos holds the raw drag position; only what's shown and reported snaps,
  // so dragging on through the snap zone still escapes it.
  const toValue = useCallback( ( position: number, threshold: number ) => {
    "worklet";

    return snapValue !== undefined && inSnapZone( position, threshold )
      ? snapValue
      : minimumValue + position * range;
  }, [inSnapZone, minimumValue, range, snapValue] );

  const followed = typeof value === "number"
    ? undefined
    : value;
  // The value as of the last render, or for a followed one, as it last settled
  const [settledValue, setSettledValue] = useState( minimumValue );
  const renderedValue = typeof value === "number"
    ? value
    : settledValue;
  const rawPos = useSharedValue( toPos( renderedValue ) );
  const thumbPos = useSharedValue( toPos( renderedValue ) );
  const lastX = useSharedValue( 0 );
  const isDragging = useSharedValue( false );
  // How close to snapValue the current drag snaps. Smaller for a drag that
  // starts there, until it has left the snap zone.
  const dragThreshold = useSharedValue( snapThreshold );
  const trackWidthSV = useSharedValue( 0 );
  const lockOwnerId = useGestureLockOwner( gestureLock );
  // Whether the current drag owns the gesture lock and so may move the thumb.
  const ownsDrag = useSharedValue( false );

  // Follow the controlled value except while dragging, when the accumulated
  // position is authoritative (the parent's value is a rounded round-trip
  // through zoom scale and would otherwise fight the drag). The value the
  // drag ends on arrives after isDragging clears, so the thumb then settles
  // on it.
  useEffect( ( ) => {
    if ( typeof value !== "number" || isDragging.get( ) ) return;
    rawPos.set( toPos( value ) );
    thumbPos.set( toPos( value ) );
  }, [isDragging, rawPos, thumbPos, toPos, value] );

  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>( undefined );
  useEffect( ( ) => ( ) => clearTimeout( settleTimerRef.current ), [] );
  const handleFollowedChange = useCallback( ( next: number ) => {
    clearTimeout( settleTimerRef.current );
    settleTimerRef.current = setTimeout( ( ) => setSettledValue( next ), SETTLE_MS );
  }, [] );

  // The same for a followed value
  useAnimatedReaction(
    ( ) => followed?.get( ),
    ( next, previous ) => {
      if ( next === undefined || next === previous ) return;
      scheduleOnRN( handleFollowedChange, next );
      if ( isDragging.get( ) ) return;
      rawPos.set( toPos( next ) );
      thumbPos.set( toPos( next ) );
    },
    [followed, handleFollowedChange, isDragging, rawPos, thumbPos, toPos],
  );

  // Latest callbacks, read when a frame flushes or a drag ends.
  const onChangeRef = useRef( onChange );
  const onCompleteRef = useRef( onComplete );
  useLayoutEffect( ( ) => {
    onChangeRef.current = onChange;
    onCompleteRef.current = onComplete;
  }, [onChange, onComplete] );
  const pendingRef = useRef<number | null>( null );
  const frameRef = useRef<number | null>( null );

  const flushChange = useCallback( ( ) => {
    frameRef.current = null;
    const next = pendingRef.current;
    if ( next === null ) return;
    pendingRef.current = null;
    onChangeRef.current?.( next );
  }, [] );

  const reportChange = useCallback( ( next: number ) => {
    pendingRef.current = next;
    if ( frameRef.current === null ) {
      frameRef.current = requestAnimationFrame( flushChange );
    }
  }, [flushChange] );

  const finishDrag = useCallback( ( final: number ) => {
    if ( frameRef.current !== null ) cancelAnimationFrame( frameRef.current );
    flushChange( );
    onCompleteRef.current( final );
  }, [flushChange] );

  useEffect( ( ) => ( ) => {
    if ( frameRef.current !== null ) cancelAnimationFrame( frameRef.current );
  }, [] );

  const handleTrackLayout = useCallback( ( width: number ) => {
    trackWidthSV.set( width );
    setTrackWidth( width );
  }, [trackWidthSV] );

  const hasOnChange = !!onChange;
  const gesture = useMemo( ( ) => Gesture.Pan( )
    .withTestId( `FineSlider.${accessibilityLabel}` )
    .enabled( !disabled && trackWidth > 0 )
    .minDistance( 0 )
    .onStart( event => {
      const owns = claimGestureLock( gestureLock, lockOwnerId );
      ownsDrag.set( owns );
      if ( !owns ) return;
      isDragging.set( true );
      lastX.set( event.x );
      // From where the thumb is drawn, not where the last drag's finger
      // stopped inside the snap zone
      rawPos.set( thumbPos.get( ) );
      dragThreshold.set( inSnapZone( rawPos.get( ), snapThreshold )
        ? snapThreshold * SNAP_ESCAPE_SHARE
        : snapThreshold );
    } )
    .onUpdate( event => {
      if ( !ownsDrag.get( ) ) return;
      const dx = event.x - lastX.get( );
      lastX.set( event.x );
      const next = clamp01( rawPos.get( ) + dx / trackWidthSV.get( ) );
      if ( next === rawPos.get( ) ) return;
      rawPos.set( next );
      if ( !inSnapZone( next, snapThreshold ) ) dragThreshold.set( snapThreshold );
      const nextValue = toValue( next, dragThreshold.get( ) );
      thumbPos.set( toPos( nextValue ) );
      liveValue?.set( nextValue );
      if ( hasOnChange ) scheduleOnRN( reportChange, nextValue );
    } )
    .onFinalize( ( ) => {
      if ( !ownsDrag.get( ) ) return;
      ownsDrag.set( false );
      releaseGestureLock( gestureLock, lockOwnerId );
      isDragging.set( false );
      scheduleOnRN( finishDrag, toValue( rawPos.get( ), dragThreshold.get( ) ) );
    } ), [
    accessibilityLabel,
    disabled,
    dragThreshold,
    finishDrag,
    gestureLock,
    hasOnChange,
    inSnapZone,
    isDragging,
    lastX,
    liveValue,
    lockOwnerId,
    ownsDrag,
    rawPos,
    reportChange,
    snapThreshold,
    thumbPos,
    toPos,
    toValue,
    trackWidth,
    trackWidthSV,
  ] );

  // Absolute children are laid out from the row's outer edge, ignoring its
  // padding, and the track starts a thumb radius inside that. So a thumb at
  // left 0 has its centre on the start of the track, and the tick is moved in
  // by the thumb radius.
  // Moved with a transform: animating left or width lays the screen out again
  // on every frame of a drag. The filled part moves by the same amount.
  const positionStyle = useAnimatedStyle( ( ) => ( {
    transform: [{ translateX: thumbPos.get( ) * trackWidthSV.get( ) }],
  } ) );

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={styles.row}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ min: 0, max: 100, now: Math.round( toPos( renderedValue ) * 100 ) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={event => {
          const step = event.nativeEvent.actionName === "increment"
            ? 0.02
            : -0.02;
          const next = clamp01( rawPos.get( ) + step );
          const nextValue = toValue( next, snapThreshold );
          rawPos.set( next );
          thumbPos.set( toPos( nextValue ) );
          liveValue?.set( nextValue );
          onChange?.( nextValue );
          onComplete( nextValue );
        }}
      >
        <View
          style={styles.track}
          onLayout={event => handleTrackLayout( event.nativeEvent.layout.width )}
        >
          <Animated.View style={[styles.filled, positionStyle]} />
        </View>
        {snapValue !== undefined && trackWidth > 0 && (
          <View
            testID="FineSlider.tick"
            style={[
              styles.tick,
              // Within the track even when the snap value is at either end
              { left: THUMB_SIZE / 2 + toPos( snapValue ) * ( trackWidth - TICK_WIDTH ) },
            ]}
          />
        )}
        <Animated.View style={[styles.thumb, positionStyle]} />
      </View>
    </GestureDetector>
  );
};

export default FineSlider;
