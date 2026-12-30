import type { NativeSyntheticEvent, ViewProps } from "react-native";
import { Platform, requireNativeComponent } from "react-native";

interface PlayerProps extends ViewProps {
  uri: string;
  // The clip to loop, in seconds of the video, and the frames a second to show
  clipStart: number;
  clipEnd: number;
  frameRate: number;
  playing: boolean;
  // The moment to show while not playing, and to start playing from
  seconds: number;
  // Once, when there's a picture
  onClipReady: ( ) => void;
  // Many times a second while playing
  onClipTime: ( event: NativeSyntheticEvent<{ seconds: number }> ) => void;
}

interface FilmstripProps extends ViewProps {
  uri: string;
  windowStart: number;
  windowEnd: number;
}

// Drawn by ios/iNaturalistReactNative/VideoTrimViews.m. Registered once here:
// requireNativeComponent throws when a name is registered twice.
export const VideoClipPlayer = Platform.OS === "ios"
  ? requireNativeComponent<PlayerProps>( "VideoClipPlayer" )
  : null;

export const VideoFilmstrip = Platform.OS === "ios"
  ? requireNativeComponent<FilmstripProps>( "VideoFilmstrip" )
  : null;
