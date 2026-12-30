/* global requestAnimationFrame, cancelAnimationFrame */
import { View } from "components/styledComponents";
import React, {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from "react";
import { StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import type { SharedValue } from "react-native-reanimated";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useTranslation } from "sharedHooks";
import usePreventSwipeBack from "sharedHooks/usePreventSwipeBack";
import colors from "styles/tailwindColors";

import type { VideoWindow } from "./helpers/videoClip";
import {
  formatClipTime, moveClipEnd, moveClipStart, zoomedWindow,
} from "./helpers/videoClip";
import type { VideoClip } from "./helpers/videoImportHelpers";
import { VideoFilmstrip } from "./videoTrimViews";

const STRIP_HEIGHT = 52;
const HANDLE_WIDTH = 16;
const BORDER_WIDTH = 3;
const PLAYHEAD_WIDTH = 4;
// How far inside the clip a touch still takes hold of a handle. Less for a clip
// drawn too narrow to leave room between them for the playhead.
const HANDLE_REACH = 16;
// Holding a handle still this long zooms the strip in, as in Apple Photos
const ZOOM_DELAY_MS = 500;
// A finger at rest still wavers by about this many points
const STILL_DISTANCE = 3;
const NUDGE_SECONDS = 0.1;

type Part = "start" | "end" | "playhead";

const clamp = ( value: number, min: number, max: number ) => Math.min(
  Math.max( value, min ),
  max,
);

const styles = StyleSheet.create( {
  border: {
    borderBottomWidth: BORDER_WIDTH,
    borderColor: colors.inatGreen,
    borderTopWidth: BORDER_WIDTH,
    bottom: 0,
    position: "absolute",
    top: 0,
  },
  filmstrip: {
    bottom: BORDER_WIDTH,
    left: HANDLE_WIDTH,
    position: "absolute",
    right: HANDLE_WIDTH,
    top: BORDER_WIDTH,
  },
  handle: {
    alignItems: "center",
    backgroundColor: colors.inatGreen,
    bottom: 0,
    justifyContent: "center",
    position: "absolute",
    top: 0,
    width: HANDLE_WIDTH,
  },
  playhead: {
    backgroundColor: colors.white,
    borderRadius: PLAYHEAD_WIDTH / 2,
    bottom: 0,
    left: HANDLE_WIDTH - PLAYHEAD_WIDTH / 2,
    position: "absolute",
    top: 0,
    width: PLAYHEAD_WIDTH,
  },
  strip: {
    flex: 1,
    height: STRIP_HEIGHT,
    overflow: "hidden",
  },
} );

interface HandleProps {
  label: string;
  seconds: number;
  left: number;
  disabled: boolean;
  onNudge: ( seconds: number ) => void;
  testID: string;
}

const Handle = ( {
  label, seconds, left, disabled, onNudge, testID,
}: HandleProps ) => (
  <View
    style={[styles.handle, { left }]}
    accessible
    accessibilityRole="adjustable"
    accessibilityLabel={label}
    accessibilityState={{ disabled }}
    accessibilityValue={{ text: formatClipTime( seconds ) }}
    accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
    onAccessibilityAction={event => {
      if ( disabled ) return;
      onNudge( event.nativeEvent.actionName === "increment"
        ? seconds + NUDGE_SECONDS
        : seconds - NUDGE_SECONDS );
    }}
    testID={testID}
  >
    <View className="w-[3px] h-5 rounded-full bg-white" />
  </View>
);

interface Props {
  videoUri: string;
  videoSeconds: number;
  clip: VideoClip;
  // In seconds of the video. Shared, so playing doesn't re-render this.
  playhead: SharedValue<number>;
  disabled: boolean;
  onScrubbingChange: ( isScrubbing: boolean ) => void;
  // The clip as it now is, and the moment under the finger. At most once a
  // frame during a drag.
  onChange: ( clip: VideoClip, seconds: number ) => void;
}

// The video as a strip of frames, with a handle at each end of the clip and a
// playhead between them. Dragging any of the three reports the moment it's at,
// for the frame there to be shown.
const VideoTrimmer = ( {
  videoUri,
  videoSeconds,
  clip,
  playhead,
  disabled,
  onScrubbingChange,
  onChange,
}: Props ) => {
  const { t } = useTranslation( );
  usePreventSwipeBack( !disabled );
  const [width, setWidth] = useState( 0 );
  const [zoom, setZoom] = useState<VideoWindow | null>( null );
  const [dragging, setDragging] = useState<Part | null>( null );

  const windowStart = zoom?.start ?? 0;
  const windowEnd = zoom?.end ?? videoSeconds;
  // The handles sit outside the clip, so there's room for one at either end
  const videoWidth = Math.max( width - HANDLE_WIDTH * 2, 0 );
  const pointsPerSecond = videoWidth / ( windowEnd - windowStart );
  const xOf = ( seconds: number ) => HANDLE_WIDTH + ( seconds - windowStart ) * pointsPerSecond;
  const startX = xOf( clip.start );
  const endX = xOf( clip.end );

  // What the gesture works from, as of the last render
  const latest = {
    clip, videoSeconds, windowStart, pointsPerSecond, startX, endX, onChange, onScrubbingChange,
  };
  const latestRef = useRef( latest );
  useLayoutEffect( ( ) => { latestRef.current = latest; } );

  // offset is from the finger to the edge it's dragging, which doesn't jump to
  // the finger when touched. restX is where the finger last came to rest.
  const dragRef = useRef<{ part: Part; offset: number; x: number; restX: number } | null>( null );
  const frameRef = useRef<number | null>( null );
  const zoomTimerRef = useRef<ReturnType<typeof setTimeout>>( undefined );

  const cancelScheduled = useCallback( ( ) => {
    clearTimeout( zoomTimerRef.current );
    if ( frameRef.current !== null ) cancelAnimationFrame( frameRef.current );
    frameRef.current = null;
  }, [] );
  useEffect( ( ) => cancelScheduled, [cancelScheduled] );

  // Moves what's being dragged to where the finger is
  const moveToFinger = useCallback( ( ) => {
    frameRef.current = null;
    const drag = dragRef.current;
    if ( !drag ) return;
    const now = latestRef.current;
    if ( now.pointsPerSecond <= 0 ) return;
    const seconds = now.windowStart
      + ( drag.x + drag.offset - HANDLE_WIDTH ) / now.pointsPerSecond;
    if ( drag.part === "playhead" ) {
      now.onChange( now.clip, clamp( seconds, now.clip.start, now.clip.end ) );
    } else if ( drag.part === "start" ) {
      const next = moveClipStart( now.clip, seconds, now.videoSeconds );
      now.onChange( next, next.start );
    } else {
      const next = moveClipEnd( now.clip, seconds, now.videoSeconds );
      now.onChange( next, next.end );
    }
  }, [] );

  const zoomIfStill = useCallback( ( ) => {
    clearTimeout( zoomTimerRef.current );
    zoomTimerRef.current = setTimeout( ( ) => {
      const drag = dragRef.current;
      if ( !drag || drag.part === "playhead" ) return;
      const now = latestRef.current;
      setZoom( current => current ?? zoomedWindow( now.clip[drag.part], now.videoSeconds ) );
    }, ZOOM_DELAY_MS );
  }, [] );

  const beginDrag = useCallback( ( x: number ) => {
    const now = latestRef.current;
    const reach = Math.min( HANDLE_REACH, ( now.endX - now.startX ) / 3 );
    let part: Part = "playhead";
    let offset = 0;
    if ( x < now.startX + reach ) {
      part = "start";
      offset = now.startX - x;
    } else if ( x > now.endX - reach ) {
      part = "end";
      offset = now.endX - x;
    }
    dragRef.current = {
      part, offset, x, restX: x,
    };
    setDragging( part );
    now.onScrubbingChange( true );
    moveToFinger( );
    zoomIfStill( );
  }, [moveToFinger, zoomIfStill] );

  const continueDrag = useCallback( ( x: number ) => {
    const drag = dragRef.current;
    if ( !drag ) return;
    drag.x = x;
    if ( Math.abs( x - drag.restX ) > STILL_DISTANCE ) {
      drag.restX = x;
      zoomIfStill( );
    }
    // Touches that arrive while a render is still running are merged rather
    // than queuing a render each
    frameRef.current ??= requestAnimationFrame( moveToFinger );
  }, [moveToFinger, zoomIfStill] );

  const endDrag = useCallback( ( ) => {
    if ( !dragRef.current ) return;
    if ( frameRef.current !== null ) moveToFinger( );
    cancelScheduled( );
    dragRef.current = null;
    setDragging( null );
    setZoom( null );
    latestRef.current.onScrubbingChange( false );
  }, [cancelScheduled, moveToFinger] );

  const canDrag = !disabled && videoWidth > 0;
  const gesture = useMemo( ( ) => Gesture.Pan( )
    .withTestId( "VideoTrimmer" )
    .runOnJS( true )
    .enabled( canDrag )
    .maxPointers( 1 )
    .minDistance( 0 )
    .onStart( event => beginDrag( event.x ) )
    .onUpdate( event => continueDrag( event.x ) )
    .onFinalize( endDrag ), [beginDrag, canDrag, continueDrag, endDrag] );

  const playheadStyle = useAnimatedStyle( ( ) => ( {
    transform: [{ translateX: ( playhead.get( ) - windowStart ) * pointsPerSecond }],
  } ), [playhead, pointsPerSecond, windowStart] );

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={styles.strip}
        onLayout={event => setWidth( event.nativeEvent.layout.width )}
        testID="VideoTrimmer"
      >
        {VideoFilmstrip && (
          <VideoFilmstrip
            uri={videoUri}
            windowStart={windowStart}
            windowEnd={windowEnd}
            style={styles.filmstrip}
            pointerEvents="none"
            testID="VideoTrimmer.filmstrip"
          />
        )}
        {videoWidth > 0 && (
          <>
            {/* The parts of the video left out of the clip */}
            <View
              className="absolute left-0 h-full bg-black/60"
              style={{ width: Math.max( startX, 0 ) }}
            />
            <View
              className="absolute right-0 h-full bg-black/60"
              style={{ width: Math.max( width - endX, 0 ) }}
            />
            {dragging !== "start" && dragging !== "end" && (
              <Animated.View style={[styles.playhead, playheadStyle]} />
            )}
            <View style={[styles.border, { left: startX, width: endX - startX }]} />
            <Handle
              label={t( "GIF-start" )}
              seconds={clip.start}
              left={startX - HANDLE_WIDTH}
              disabled={disabled}
              onNudge={seconds => {
                const next = moveClipStart( clip, seconds, videoSeconds );
                onChange( next, next.start );
              }}
              testID="VideoTrimmer.start"
            />
            <Handle
              label={t( "GIF-end" )}
              seconds={clip.end}
              left={endX}
              disabled={disabled}
              onNudge={seconds => {
                const next = moveClipEnd( clip, seconds, videoSeconds );
                onChange( next, next.end );
              }}
              testID="VideoTrimmer.end"
            />
          </>
        )}
      </View>
    </GestureDetector>
  );
};

export default VideoTrimmer;
