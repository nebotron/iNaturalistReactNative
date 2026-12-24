import type { ApiObservation } from "api/types";
import { INatIcon } from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import React, { useMemo, useRef } from "react";
import type { GestureResponderEvent } from "react-native";
import RealmObservation from "realmModels/Observation";
import type { RealmObservation as RealmObservationType } from "realmModels/types";
import type { UserPojo } from "realmModels/User";
import { useLayoutPrefs, useListItemObservation, useTranslation } from "sharedHooks";
import useTapUnlessDoubleTap from "sharedHooks/imageZoom/useTapUnlessDoubleTap";
import useStore from "stores/useStore";
import colors from "styles/tailwindColors";

import ObsGridItem from "./ObsGridItem";
import ObsListItem from "./ObsListItem";
import SmallGridObsItem from "./SmallGridObsItem";
import withLocalPhotoEdits from "./withLocalPhotoEdits";

// A finger that moved further than this between press-in and release was
// swiping (through a grid tile's photos, say), not tapping. Matches the
// photo carousel's swipe activation offset.
const TAP_SLOP = 10;

interface Props {
  currentUser: UserPojo | null;
  queued: boolean;
  explore: boolean;
  hideMetadata?: boolean;
  hideObsUploadStatus?: boolean;
  hideObsStatus?: boolean;
  isSimpleObsStatus?: boolean;
  hideRGLabel?: boolean;
  apiObservation?: ApiObservation;
  // A caller that already reads the observation from Realm passes it here, so this doesn't
  // subscribe to it a second time
  observation?: RealmObservationType | null;
  onUploadButtonPress: ( ) => void;
  onItemPress: ( ) => void;
  // only meaningful for layout === "grid"
  gridItemStyle?: object;
  // only meaningful for layout === "smallGrid"
  height?: number;
  width?: number;
  layout: "list" | "grid" | "smallGrid";
  uuid: string;
  // undefined here can mean "not currently uploading," which we use to decide
  // whether to render an upload icon at all. Don't default/coalesce this at call sites.
  uploadProgress?: number;
  unsynced: boolean;
  squareCorners?: boolean;
  // Long press starts selecting observations to combine
  selectable?: boolean;
}

const ObsPressable = ( {
  currentUser,
  queued,
  explore,
  hideMetadata,
  hideObsUploadStatus,
  hideObsStatus,
  isSimpleObsStatus,
  hideRGLabel,
  apiObservation,
  observation: observationProp,
  onUploadButtonPress,
  onItemPress,
  gridItemStyle,
  height,
  width,
  layout,
  uuid,
  uploadProgress,
  unsynced,
  squareCorners = false,
  selectable = false,
}: Props ) => {
  const { t } = useTranslation( );
  const { isDefaultMode } = useLayoutPrefs( );
  // Only subscribe when nothing else supplies the observation, or when it's an
  // API copy of the user's own, whose photos may have been edited here since
  const isOwnApiObservation = !!currentUser?.login
    && apiObservation?.user?.login === currentUser.login;
  const subscribedRealmObs = useListItemObservation(
    ( apiObservation && !isOwnApiObservation ) || observationProp !== undefined
      ? null
      : uuid,
  );
  const rawRealmObs = observationProp !== undefined
    ? observationProp
    : subscribedRealmObs;
  const mappedRealmObs = useMemo( () => {
    if ( rawRealmObs === null || apiObservation ) {
      return null;
    }
    return isDefaultMode
      ? RealmObservation.mapObservationForMyObsDefaultMode( rawRealmObs )
      : RealmObservation.mapObservationForMyObsAdvancedMode( rawRealmObs );
  }, [apiObservation, rawRealmObs, isDefaultMode] );
  const editedApiObservation = useMemo(
    ( ) => apiObservation && withLocalPhotoEdits( apiObservation, subscribedRealmObs ),
    [apiObservation, subscribedRealmObs],
  );

  const selecting = useStore( state => selectable && state.combineSelection !== null );
  const selected = useStore( state => !!state.combineSelection?.includes( uuid ) );
  const setCombineSelection = useStore( state => state.setCombineSelection );

  const pressInPoint = useRef<{ x: number; y: number } | null>( null );
  // A grid tile's photo zooms on a double-tap
  const doubleTapAware = useTapUnlessDoubleTap( layout === "grid" );

  const observation = editedApiObservation || mappedRealmObs;
  if ( !observation ) return null;

  const onPressIn = ( event?: GestureResponderEvent ) => {
    doubleTapAware.onPressIn( );
    const native = event?.nativeEvent;
    pressInPoint.current = native
      ? { x: native.pageX, y: native.pageY }
      : null;
  };

  const wasSwipe = ( event?: GestureResponderEvent ) => {
    const start = pressInPoint.current;
    const native = event?.nativeEvent;
    if ( !start || !native ) return false;
    const { pageX, pageY } = native;
    return Math.abs( pageX - start.x ) > TAP_SLOP || Math.abs( pageY - start.y ) > TAP_SLOP;
  };

  const handlePress = ( ) => {
    if ( !selecting ) {
      onItemPress( );
      return;
    }
    const selection = useStore.getState( ).combineSelection || [];
    setCombineSelection( selected
      ? selection.filter( u => u !== uuid )
      : [...selection, uuid] );
  };

  let content;
  if ( layout === "grid" ) {
    content = (
      <ObsGridItem
        currentUser={currentUser}
        explore={explore}
        hideObsUploadStatus={hideObsUploadStatus}
        onUploadButtonPress={onUploadButtonPress}
        observation={observation}
        queued={queued}
        // 03022023 it seems like Flatlist is designed to work
        // better with RN styles than with Tailwind classes
        style={gridItemStyle}
        uploadProgress={uploadProgress}
        squareCorners={squareCorners}
      />
    );
  } else if ( layout === "smallGrid" ) {
    // width/height should always come from SmallGrid's renderTile. if a caller
    // somehow omits one, render nothing rather than guessing a size.
    if ( width === undefined || height === undefined ) return null;
    content = (
      <SmallGridObsItem
        currentUser={currentUser}
        height={height}
        observation={observation}
        onUploadButtonPress={onUploadButtonPress}
        queued={queued}
        uploadProgress={uploadProgress}
        width={width}
      />
    );
  } else {
    content = (
      <ObsListItem
        currentUser={currentUser}
        explore={explore}
        hideMetadata={hideMetadata}
        hideObsUploadStatus={hideObsUploadStatus}
        hideObsStatus={hideObsStatus}
        isSimpleObsStatus={isSimpleObsStatus}
        hideRGLabel={hideRGLabel}
        onUploadButtonPress={onUploadButtonPress}
        observation={observation}
        queued={queued}
        uploadProgress={uploadProgress}
        unsynced={unsynced}
      />
    );
  }

  return (
    <Pressable
      testID={`ObsPressable.${uuid}`}
      onPressIn={onPressIn}
      onPress={event => {
        if ( wasSwipe( event ) ) return;
        doubleTapAware.tap( handlePress );
      }}
      // Stays defined while selecting: if it became undefined mid-press, Pressable would
      // fire onPress on release and immediately deselect the long-pressed observation
      onLongPress={selectable
        ? ( ) => { if ( !selecting ) setCombineSelection( [uuid] ); }
        : undefined}
      accessibilityRole="link"
      accessibilityState={selecting
        ? { selected }
        : undefined}
      accessibilityHint={unsynced
        ? t( "Navigates-to-observation-edit-screen" )
        : t( "Navigates-to-observation-details" )}
      disabled={queued}
    >
      {content}
      {selected && (
        <View className="absolute inset-0 border-4 border-inatGreen items-end p-1">
          <INatIcon name="checkmark-circle" size={22} color={String( colors.inatGreen )} />
        </View>
      )}
    </Pressable>
  );
};

export default ObsPressable;
