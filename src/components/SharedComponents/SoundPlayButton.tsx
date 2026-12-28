import { NavigationContext } from "@react-navigation/native";
import {
  normalizedSoundUri, playerStarted, setPlayingAudio,
} from "components/AudioId/audioIdSession";
import INatIconButton from "components/SharedComponents/Buttons/INatIconButton";
import React, {
  useCallback, useContext, useEffect, useRef, useState,
} from "react";
import useNitroSound from "sharedHooks/useNitroSound";
import useTranslation from "sharedHooks/useTranslation";

type ButtonProps = React.ComponentProps<typeof INatIconButton>;

interface Props extends Pick<
  ButtonProps,
  "backgroundColor" | "className" | "color" | "dropShadow" | "mode" | "size" | "testID"
> {
  uri: string;
}

// Plays or stops one sound, e.g. over an observation's thumbnail.
const SoundPlayButton = ( { uri, ...buttonProps }: Props ) => {
  const { t } = useTranslation( );
  const player = useNitroSound( );
  const [playing, setPlaying] = useState( false );

  // Counts plays and stops, so a play still preparing its sound can tell that
  // it has been stopped or replaced
  const run = useRef( 0 );

  const stop = useCallback( async ( ) => {
    run.current += 1;
    setPlaying( false );
    player.removePlayBackListener( );
    player.removePlaybackEndListener( );
    await player.stopPlayer( ).catch( ( ) => undefined );
  }, [player] );

  // Each button has its own native player, so another sound starting has to
  // stop this one
  useEffect( ( ) => {
    setPlayingAudio( player, playing, stop );
    return ( ) => setPlayingAudio( player, false );
  }, [player, playing, stop] );

  // Stop when unmounted, recycled for another sound, or the screen blurs
  useEffect( ( ) => ( ) => { stop( ); }, [stop, uri] );
  // Read the context directly so this also renders outside a navigator
  const navigation = useContext( NavigationContext );
  useEffect( ( ) => navigation?.addListener( "blur", ( ) => { stop( ); } ), [navigation, stop] );

  const play = async ( ) => {
    run.current += 1;
    const thisRun = run.current;
    setPlaying( true );
    try {
      const playableUri = await normalizedSoundUri( uri );
      if ( run.current !== thisRun ) return;
      await player.startPlayer( playableUri );
      if ( run.current !== thisRun ) return;
      playerStarted( );
      player.addPlaybackEndListener( ( ) => { stop( ); } );
      player.addPlayBackListener( e => {
        if ( e.duration > 0 && e.currentPosition >= e.duration ) stop( );
      } );
    } catch {
      if ( run.current === thisRun ) setPlaying( false );
    }
  };

  return (
    <INatIconButton
      // eslint-disable-next-line react/jsx-props-no-spreading
      {...buttonProps}
      icon={playing
        ? "stop"
        : "play"}
      onPress={playing
        ? stop
        : play}
      accessibilityLabel={playing
        ? t( "Stop--audio" )
        : t( "Play--audio" )}
      accessibilityHint={playing
        ? t( "Stops-the-sound" )
        : t( "Plays-the-sound" )}
    />
  );
};

export default SoundPlayButton;
