import type { VideoClip } from "./videoImportHelpers";
import { MAX_GIF_SECONDS } from "./videoImportHelpers";

// Two frames at the lowest frame rate
const MIN_GIF_SECONDS = 1;

const clamp = ( value: number, min: number, max: number ) => Math.min(
  Math.max( value, min ),
  max,
);

// Moving one end of a clip leaves the other where it is, unless that would
// make the clip too short or too long, in which case it's pushed along.
export const moveClipStart = (
  clip: VideoClip,
  start: number,
  videoSeconds: number,
): VideoClip => {
  const minLength = Math.min( MIN_GIF_SECONDS, videoSeconds );
  const newStart = clamp( start, 0, videoSeconds - minLength );
  return {
    ...clip,
    start: newStart,
    end: clamp(
      clip.end,
      newStart + minLength,
      Math.min( newStart + MAX_GIF_SECONDS, videoSeconds ),
    ),
  };
};

export const moveClipEnd = (
  clip: VideoClip,
  end: number,
  videoSeconds: number,
): VideoClip => {
  const minLength = Math.min( MIN_GIF_SECONDS, videoSeconds );
  const newEnd = clamp( end, minLength, videoSeconds );
  return {
    ...clip,
    start: clamp( clip.start, Math.max( newEnd - MAX_GIF_SECONDS, 0 ), newEnd - minLength ),
    end: newEnd,
  };
};

// e.g. 1:05.3
export const formatClipTime = ( seconds: number ): string => {
  const tenths = Math.round( seconds * 10 );
  const minutes = Math.floor( tenths / 600 );
  return `${minutes}:${( ( tenths % 600 ) / 10 ).toFixed( 1 ).padStart( 4, "0" )}`;
};

// The part of a video the trimmer's strip of frames shows
export interface VideoWindow {
  start: number;
  end: number;
}

// How much of a video the strip shows while zoomed in for fine trimming
const ZOOMED_SECONDS = 5;

// The strip zoomed in around one moment, which stays where it was on the strip,
// so that a finger resting on it still is. null for a video too short to need it.
export const zoomedWindow = ( seconds: number, videoSeconds: number ): VideoWindow | null => {
  if ( videoSeconds < ZOOMED_SECONDS * 1.5 ) return null;
  const start = seconds * ( 1 - ZOOMED_SECONDS / videoSeconds );
  return { start, end: start + ZOOMED_SECONDS };
};
