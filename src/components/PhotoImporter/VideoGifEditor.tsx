import { unlink } from "@dr.pogodin/react-native-fs";
import classnames from "classnames";
import FineSlider from "components/MediaViewer/FineSlider";
import {
  ActivityIndicator, Body2, CachedImage, INatIconButton,
} from "components/SharedComponents";
import Modal from "components/SharedComponents/Modal";
import { Pressable, View } from "components/styledComponents";
import React, {
  useCallback, useEffect, useRef, useState,
} from "react";
import { Alert, StatusBar } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { log } from "sharedHelpers/logger";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import { useTranslation } from "sharedHooks";
import colors from "styles/tailwindColors";

import type { VideoGifPhoto } from "./helpers/saveVideoGif";
import saveVideoGif from "./helpers/saveVideoGif";
import { formatClipTime, moveClipEnd, moveClipStart } from "./helpers/videoClip";
import type { VideoClip } from "./helpers/videoImportHelpers";
import {
  defaultVideoClip,
  GIF_FRAME_RATES,
  makeVideoGif,
  videoDuration,
} from "./helpers/videoImportHelpers";

const logger = log.extend( "VideoGifEditor" );

// GestureHandlerRootView is third-party and not registered with nativewind
const ROOT_STYLE = { flex: 1 } as const;
const PREVIEW_STYLE = { width: "100%", height: "100%" } as const;

// How long the clip has to rest before its preview is made
const PREVIEW_DELAY_MS = 300;
const NUDGE_SECONDS = 0.1;

const isSameClip = ( a: VideoClip, b: VideoClip ) => (
  a.start === b.start && a.end === b.end && a.fps === b.fps
);

const deletePreview = ( uri: string ) => {
  unlink( stripFilePrefix( uri ) ).catch( ( ) => undefined );
};

// A looping preview of the clip, made again each time the clip changes. One is
// made at a time: changes that arrive meanwhile wait, and only the last counts.
const useGifPreview = (
  videoUri: string | undefined,
  clip: VideoClip | null,
  onError: ( error: unknown ) => void,
) => {
  const [previewUri, setPreviewUri] = useState<string | null>( null );
  const [isLoading, setIsLoading] = useState( false );
  const wantedRef = useRef<VideoClip | null>( null );
  const isMakingRef = useRef( false );
  const isMountedRef = useRef( true );
  const firstClipRef = useRef<VideoClip | null>( null );

  useEffect( ( ) => {
    isMountedRef.current = true;
    return ( ) => { isMountedRef.current = false; };
  }, [] );

  useEffect( ( ) => ( ) => {
    if ( previewUri ) deletePreview( previewUri );
  }, [previewUri] );

  const makePreviews = useCallback( async ( ) => {
    if ( isMakingRef.current || !videoUri ) return;
    isMakingRef.current = true;
    while ( wantedRef.current && isMountedRef.current ) {
      const wanted = wantedRef.current;
      wantedRef.current = null;
      try {
        // eslint-disable-next-line no-await-in-loop
        const uri = await makeVideoGif( videoUri, wanted, { preview: true } );
        if ( isMountedRef.current && !wantedRef.current ) {
          setPreviewUri( uri );
        } else {
          deletePreview( uri );
        }
      } catch ( error ) {
        if ( isMountedRef.current && !wantedRef.current ) onError( error );
      }
    }
    isMakingRef.current = false;
    if ( isMountedRef.current ) setIsLoading( false );
  }, [onError, videoUri] );

  useEffect( ( ) => {
    if ( !clip ) return ( ) => undefined;
    // The GIF being edited already shows the clip the editor opens with
    firstClipRef.current ??= clip;
    if ( clip === firstClipRef.current ) return ( ) => undefined;
    const timer = setTimeout( ( ) => {
      wantedRef.current = clip;
      setIsLoading( true );
      makePreviews( );
    }, PREVIEW_DELAY_MS );
    return ( ) => clearTimeout( timer );
  }, [clip, makePreviews] );

  return { previewUri, isLoading };
};

interface ClipSliderProps {
  label: string;
  earlierLabel: string;
  laterLabel: string;
  value: number;
  videoSeconds: number;
  disabled: boolean;
  onChange: ( seconds: number ) => void;
  onComplete: ( seconds: number ) => void;
  testID: string;
}

const ClipSlider = ( {
  label,
  earlierLabel,
  laterLabel,
  value,
  videoSeconds,
  disabled,
  onChange,
  onComplete,
  testID,
}: ClipSliderProps ) => (
  <View>
    <View className="flex-row justify-between px-2">
      <Body2 className="text-white">{label}</Body2>
      <Body2 className="text-white" testID={`${testID}.time`}>{formatClipTime( value )}</Body2>
    </View>
    <View className="flex-row items-center">
      <INatIconButton
        icon="chevron-left"
        color={colors.white}
        size={16}
        accessibilityLabel={earlierLabel}
        disabled={disabled}
        onPress={( ) => onComplete( value - NUDGE_SECONDS )}
        testID={`${testID}.earlier`}
      />
      <FineSlider
        value={value}
        maximumValue={videoSeconds}
        accessibilityLabel={label}
        disabled={disabled}
        onChange={onChange}
        onComplete={onComplete}
      />
      <INatIconButton
        icon="chevron-left"
        color={colors.white}
        size={16}
        accessibilityLabel={laterLabel}
        disabled={disabled}
        onPress={( ) => onComplete( value + NUDGE_SECONDS )}
        style={{ transform: [{ scaleX: -1 }] }}
        testID={`${testID}.later`}
      />
    </View>
  </View>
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
  // The clip as it's drawn, which follows a slider while it's dragged, and as
  // the last change left it, which is what's previewed and saved
  const [clip, setClip] = useState<VideoClip | null>( null );
  const [settledClip, setSettledClip] = useState<VideoClip | null>( null );
  const [isSaving, setIsSaving] = useState( false );
  const { videoUri, videoClip } = photo;

  const showError = useCallback( ( error: unknown ) => {
    logger.error( "Could not make a GIF from a video", error );
    Alert.alert( t( "Something-went-wrong" ) );
  }, [t] );

  const { previewUri, isLoading } = useGifPreview( videoUri, settledClip, showError );

  useEffect( ( ) => {
    if ( !videoUri ) return ( ) => undefined;
    let cancelled = false;
    videoDuration( videoUri ).then( seconds => {
      if ( cancelled ) return;
      const initialClip = videoClip ?? defaultVideoClip( seconds );
      setVideoSeconds( seconds );
      setClip( initialClip );
      setSettledClip( initialClip );
    } ).catch( error => {
      if ( cancelled ) return;
      showError( error );
      onClose( );
    } );
    return ( ) => { cancelled = true; };
  }, [onClose, showError, videoClip, videoUri] );

  const settle = ( next: VideoClip ) => {
    setClip( next );
    setSettledClip( next );
  };

  const save = async ( ) => {
    if ( !clip || !videoSeconds ) return;
    if ( isSameClip( clip, videoClip ?? defaultVideoClip( videoSeconds ) ) ) {
      onClose( );
      return;
    }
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
              <CachedImage
                source={{ uri: previewUri ?? photo.image.uri }}
                resizeMode="contain"
                style={PREVIEW_STYLE}
                testID="VideoGifEditor.preview"
              />
              {( isLoading || !clip ) && (
                <View className="absolute inset-0 items-center justify-center bg-black/40">
                  <ActivityIndicator size={50} />
                </View>
              )}
            </View>
            {clip && videoSeconds && (
              <View className="px-4 pt-4 gap-3">
                <ClipSlider
                  label={t( "GIF-start" )}
                  earlierLabel={t( "Move-GIF-start-earlier" )}
                  laterLabel={t( "Move-GIF-start-later" )}
                  value={clip.start}
                  videoSeconds={videoSeconds}
                  disabled={isSaving}
                  onChange={start => setClip( moveClipStart( clip, start, videoSeconds ) )}
                  onComplete={start => settle( moveClipStart( clip, start, videoSeconds ) )}
                  testID="VideoGifEditor.start"
                />
                <ClipSlider
                  label={t( "GIF-end" )}
                  earlierLabel={t( "Move-GIF-end-earlier" )}
                  laterLabel={t( "Move-GIF-end-later" )}
                  value={clip.end}
                  videoSeconds={videoSeconds}
                  disabled={isSaving}
                  onChange={end => setClip( moveClipEnd( clip, end, videoSeconds ) )}
                  onComplete={end => settle( moveClipEnd( clip, end, videoSeconds ) )}
                  testID="VideoGifEditor.end"
                />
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
                        onPress={( ) => settle( { ...clip, fps } )}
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
