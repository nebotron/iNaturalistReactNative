import { useFocusEffect, useNavigation } from "@react-navigation/native";
import MyObservationsStackNavigator
  from "navigation/StackNavigators/MyObservationsStackNavigator";
import type { TabStackScreenProps } from "navigation/types";
import React, { useCallback, useEffect, useState } from "react";
import useStore from "stores/useStore";

// Not every platform reports the covering screen's transition ending to the
// screen underneath, so a blur alone also lets My Observations go once a push
// has certainly finished animating
const UNMOUNT_AFTER_BLUR_MS = 1000;

// The bulk ID flow is pushed over My Observations, and My Observations kept
// rendering underneath it: every species picked saves an observation and
// starts its upload, and each save and upload progress tick re-rendered the
// list nobody could see while the user waited for the next observation. So
// while that flow covers it, My Observations isn't mounted at all. Everything
// it needs to come back as it was (view, sort, search, scroll offset) is in
// the store. It goes once the flow's first screen has finished sliding over
// it, so the push doesn't reveal a blank screen, and comes back as soon as a
// return to it starts: when the flow exits, which clears bulkUploadMode before
// navigating, or a back press or swipe begins.
const MyObservationsContainer = ( ) => {
  const navigation = useNavigation<TabStackScreenProps<"ObsList">["navigation"]>( );
  const bulkUploadMode = useStore( state => state.bulkUploadMode );
  const setBulkUploadMode = useStore( state => state.setBulkUploadMode );
  const [covered, setCovered] = useState( false );

  useFocusEffect( useCallback( ( ) => {
    setCovered( false );
    // Back on My Observations means the bulk ID flow is over, even if it was
    // left by going back rather than through its exit, which resets the flag
    if ( useStore.getState( ).bulkUploadMode ) setBulkUploadMode( false );
    return ( ) => undefined;
  }, [setBulkUploadMode] ) );

  useEffect( ( ) => {
    if ( !bulkUploadMode ) return ( ) => undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cover = ( ) => {
      if ( timer ) clearTimeout( timer );
      timer = null;
      if ( !navigation.isFocused( ) ) setCovered( true );
    };
    const uncover = ( ) => {
      if ( timer ) clearTimeout( timer );
      timer = null;
      setCovered( false );
    };
    const unsubscribeBlur = navigation.addListener( "blur", ( ) => {
      if ( timer ) clearTimeout( timer );
      timer = setTimeout( cover, UNMOUNT_AFTER_BLUR_MS );
    } );
    const unsubscribeTransitionEnd = navigation.addListener( "transitionEnd", event => {
      if ( event.data.closing ) cover( );
    } );
    const unsubscribeTransitionStart = navigation.addListener( "transitionStart", event => {
      if ( !event.data.closing ) uncover( );
    } );
    // The flow is already open when this runs: My Observations is covered by
    // the time the store change that opened it has rendered here
    if ( !navigation.isFocused( ) ) {
      timer = setTimeout( cover, UNMOUNT_AFTER_BLUR_MS );
    }
    return ( ) => {
      if ( timer ) clearTimeout( timer );
      unsubscribeBlur( );
      unsubscribeTransitionEnd( );
      unsubscribeTransitionStart( );
    };
  }, [bulkUploadMode, navigation] );

  if ( bulkUploadMode && covered ) return null;
  return <MyObservationsStackNavigator />;
};

export default MyObservationsContainer;
