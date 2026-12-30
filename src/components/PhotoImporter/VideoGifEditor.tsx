import classnames from "classnames";
import {
  ActivityIndicator, Body2, CachedImage, INatIconButton,
} from "components/SharedComponents";
import Modal from "components/SharedComponents/Modal";
import { Pressable, View } from "components/styledComponents";
import React, {
  useCallback, useEffect, useState,
} from "react";
import { Alert, StatusBar, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { log } from "sharedHelpers/logger";
import { useTranslation } from "sharedHooks";
import colors from "styles/tailwindColors";

import type { VideoGifPhoto } from "./helpers/saveVideoGif";
import saveVideoGif from "./helpers/saveVideoGif";
import { formatClipTime } from "./helpers/videoClip";
import type { VideoClip } from "./helpers/videoImportHelpers";
import {
  defaultVideoClip,
  GIF_FRAME_RATES,
  videoDuration,
} from "./helpers/videoImportHelpers";
import VideoTrimmer from "./VideoTrimmer";
import { VideoClipPlayer } from "./videoTrimViews";

const logger = log.extend( "VideoGifEditor" );

// GestureHandlerRootView is third-party and not registered with nativewind
const ROOT_STYLE = { flex: 1 } as const;
const PREVIEW_STYLE = { width: "100%", height: "100%" } as const;

const isSameClip = ( a: VideoClip, b: VideoClip ) => (
  a.start === b.start && a.end === b.end && a.fps === b.fps
);

interface Props {
  photo: VideoGifPhoto;
  onClose: ( ) => void;
}

// Trims a GIF made from a video and sets its frame rate, by making it again
// from the video.
const VideoGifEditor = ( { photo, onClose }: Props ) => {
  const { t } = useTranslation( );
  const insets = useSafeAreaInsets( );
  const [videoSeconds, setVideoSeconds] = useState<number | null>( null );
  const [clip, setClip] = useState<VideoClip | null>( null );
  // The moment shown while the clip isn't playing
  const [seconds, setSeconds] = useState( 0 );
  // Where the clip is up to, as drawn on the trimmer. Shared, so that playing
  // doesn't re-render the editor every frame.
  const playhead = useSharedValue( 0 );
  const [isPlaying, setIsPlaying] = useState( true );
  const [isScrubbing, setIsScrubbing] = useState( false );
  const [isPlayerReady, setIsPlayerReady] = useState( false );
  const [isSaving, setIsSaving] = useState( false );
  const { videoUri, videoClip } = photo;

  const showError = useCallback( ( error: unknown ) => {
    logger.error( "Could not make a GIF from a video", error );
    Alert.alert( t( "Something-went-wrong" ) );
  }, [t] );

  const showMoment = useCallback( ( moment: number ) => {
    playhead.set( moment );
    setSeconds( moment );
  }, [playhead] );

  useEffect( ( ) => {
    if ( !videoUri ) return ( ) => undefined;
    let cancelled = false;
    videoDuration( videoUri ).then( seconds => {
      if ( cancelled ) return;
      const initialClip = videoClip ?? defaultVideoClip( seconds );
      setVideoSeconds( seconds );
      setClip( initialClip );
      showMoment( initialClip.start );
    } ).catch( error => {
      if ( cancelled ) return;
      showError( error );
      onClose( );
    } );
    return ( ) => { cancelled = true; };
  }, [onClose, showError, showMoment, videoClip, videoUri] );

  const handleTrim = ( next: VideoClip, moment: number ) => {
    setClip( next );
    showMoment( moment );
  };

  const togglePlaying = ( ) => {
    // Pauses on the frame that's showing
    if ( isPlaying ) setSeconds( playhead.get( ) );
    setIsPlaying( !isPlaying );
  };

  const save = async ( ) => {
    if ( !clip || !videoSeconds ) return;
    if ( isSameClip( clip, videoClip ?? defaultVideoClip( videoSeconds ) ) ) {
      onClose( );
      return;
    }
    setSeconds( playhead.get( ) );
    setIsSaving( true );
    try {
      await saveVideoGif( photo, clip );
      onClose( );
    } catch ( error ) {
      setIsSaving( false );
      showError( error );
    }
  };

  const closeUnlessSaving = ( ) => {
    if ( !isSaving ) onClose( );
  };

  return (
    <Modal
      showModal
      fullScreen
      closeModal={closeUnlessSaving}
      disableSwipeDirection
      modal={(
        <View
          className="flex-1 bg-black"
          style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
        >
          <StatusBar barStyle="light-content" />
          <GestureHandlerRootView style={ROOT_STYLE}>
            <View className="flex-1 items-center justify-center">
              {!isPlayerReady && (
                <CachedImage
                  source={{ uri: photo.image.uri }}
                  resizeMode="contain"
                  style={PREVIEW_STYLE}
                  testID="VideoGifEditor.gif"
                />
              )}
              {clip && videoUri && VideoClipPlayer && (
                <VideoClipPlayer
                  uri={videoUri}
                  clipStart={clip.start}
                  clipEnd={clip.end}
                  frameRate={clip.fps}
                  playing={isPlaying && !isScrubbing && !isSaving}
                  seconds={seconds}
                  onClipReady={( ) => setIsPlayerReady( true )}
                  onClipTime={event => {
                    // One sent just before a drag began would move the playhead back
                    if ( isPlaying && !isScrubbing ) playhead.set( event.nativeEvent.seconds );
                  }}
                  style={StyleSheet.absoluteFill}
                  testID="VideoGifEditor.player"
                />
              )}
              {!clip && (
                <View className="absolute inset-0 items-center justify-center bg-black/40">
                  <ActivityIndicator size={50} />
                </View>
              )}
            </View>
            {clip && videoSeconds && videoUri && (
              <View className="px-4 pt-4 gap-3">
                <View className="flex-row justify-between px-2">
                  <Body2 className="text-white" testID="VideoGifEditor.start.time">
                    {formatClipTime( clip.start )}
                  </Body2>
                  <Body2 className="text-white" testID="VideoGifEditor.duration">
                    {formatClipTime( clip.end - clip.start )}
                  </Body2>
                  <Body2 className="text-white" testID="VideoGifEditor.end.time">
                    {formatClipTime( clip.end )}
                  </Body2>
                </View>
                <View className="flex-row items-center">
                  <INatIconButton
                    icon={isPlaying
                      ? "pause"
                      : "play"}
                    color={colors.white}
                    size={20}
                    accessibilityLabel={isPlaying
                      ? t( "Pause-GIF" )
                      : t( "Play-GIF" )}
                    disabled={isSaving}
                    onPress={togglePlaying}
                    testID="VideoGifEditor.play"
                  />
                  <VideoTrimmer
                    videoUri={videoUri}
                    videoSeconds={videoSeconds}
                    clip={clip}
                    playhead={playhead}
                    disabled={isSaving}
                    onScrubbingChange={setIsScrubbing}
                    onChange={handleTrim}
                  />
                </View>
                <View className="flex-row items-center justify-between px-2">
                  <Body2 className="text-white">{t( "Frames-per-second" )}</Body2>
                  <View className="flex-row gap-2">
                    {GIF_FRAME_RATES.map( fps => (
                      <Pressable
                        key={fps}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: clip.fps === fps, disabled: isSaving }}
                        className={classnames(
                          "min-w-[44px] h-[44px] items-center justify-center rounded-lg border",
                          clip.fps === fps
                            ? "bg-inatGreen border-inatGreen"
                            : "border-white",
                        )}
                        disabled={isSaving}
                        onPress={( ) => setClip( { ...clip, fps } )}
                        testID={`VideoGifEditor.fps.${fps}`}
                      >
                        <Body2 className="text-white">{fps}</Body2>
                      </Pressable>
                    ) )}
                  </View>
                </View>
              </View>
            )}
            <View className="flex-row justify-between items-center px-4 py-4">
              <INatIconButton
                icon="close"
                color={colors.white}
                size={22}
                width={50}
                height={50}
                accessibilityLabel={t( "Cancel" )}
                onPress={onClose}
                disabled={isSaving}
                testID="VideoGifEditor.cancel"
              />
              {isSaving
                ? <ActivityIndicator size={50} />
                : (
                  <INatIconButton
                    icon="check"
                    mode="contained"
                    backgroundColor={colors.inatGreen}
                    color={colors.white}
                    size={22}
                    width={50}
                    height={50}
                    accessibilityLabel={t( "Save-GIF" )}
                    onPress={save}
                    disabled={!clip}
                    testID="VideoGifEditor.save"
                  />
                )}
            </View>
          </GestureHandlerRootView>
        </View>
      )}
    />
  );
};

export default VideoGifEditor;
