import {
  Body2, Heading4, INatIconButton, RadioButtonRow, SwitchRow,
} from "components/SharedComponents";
import {
  KeyboardAvoidingView, Modal, ScrollView, TextInput, View,
} from "components/styledComponents";
import type { TFunction } from "i18next";
import React, { useRef, useState } from "react";
import {
  Platform, Pressable, StyleSheet, useWindowDimensions,
} from "react-native";
import Animated, {
  Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HABITATS_AVAILABLE } from "sharedHelpers/speciesHabitats";
import { useTranslation } from "sharedHooks";
import useKeyboardInfo from "sharedHooks/useKeyboardInfo";
import type { HotspotMode, HotspotSettings } from "stores/createLayoutSlice";
import useStore from "stores/useStore";

type NumericSettingKey = {
  [K in keyof HotspotSettings]: HotspotSettings[K] extends number
    ? K
    : never;
}[keyof HotspotSettings];

const MODES: {
  mode: HotspotMode;
  label: ( t: TFunction ) => string;
  description: ( t: TFunction ) => string;
}[] = [
  {
    mode: "none",
    label: t => t( "Hotspot-mode-actual-species" ),
    description: t => t( "Hotspot-mode-actual-species-description" ),
  },
  ...( HABITATS_AVAILABLE
    ? [{
      mode: "model" as const,
      label: ( t: TFunction ) => t( "Hotspot-mode-actual-and-predicted-species" ),
      description: ( t: TFunction ) => t( "Hotspot-mode-actual-and-predicted-species-description" ),
    }]
    : [] ),
];

const FIELDS: {
  key: NumericSettingKey;
  // Literal t( ) calls, so the i18n unused-key check sees each key
  label: ( t: TFunction ) => string;
  min: number;
  decimal?: boolean;
}[] = [
  {
    key: "hotspotClusterRadiusKm",
    label: t => t( "Hotspot-cluster-radius-km" ),
    min: 0.1,
    decimal: true,
  },
  { key: "hotspotObsPerPage", label: t => t( "Hotspot-obs-per-page" ), min: 1 },
  { key: "hotspotParkingMinutes", label: t => t( "Hotspot-parking-minutes" ), min: 0 },
  { key: "hotspotBboxPaddingKm", label: t => t( "Hotspot-bbox-padding-km" ), min: 0 },
];

const OPEN_TIMING = { duration: 300, easing: Easing.out( Easing.cubic ) };
const CLOSE_TIMING = { duration: 200, easing: Easing.in( Easing.cubic ) };

const styles = StyleSheet.create( {
  // Lets the card shrink to fit above the keyboard
  card: { flexShrink: 1 },
} );

type Field = typeof FIELDS[number];

// The value a field's text stands for, or the saved value if it isn't a number
const parseField = ( field: Field, text: string, saved: number ) => {
  const parsed = field.decimal
    ? parseFloat( text )
    : parseInt( text, 10 );
  return Number.isNaN( parsed )
    ? saved
    : Math.max( field.min, parsed );
};

interface FieldProps {
  field: Field;
  text: string;
  onChangeText: ( text: string ) => void;
  onBlur: ( ) => void;
}

const HotspotSettingField = ( {
  field, text, onChangeText, onBlur,
}: FieldProps ) => {
  const { t } = useTranslation( );
  return (
    <>
      <Body2 className="mb-2">{field.label( t )}</Body2>
      <TextInput
        accessibilityLabel={field.label( t )}
        className="border border-lightGray h-10 rounded-xl px-3 mb-5 text-base"
        keyboardType={field.decimal
          ? "decimal-pad"
          : "number-pad"}
        onBlur={onBlur}
        onChangeText={onChangeText}
        // Typing replaces the value instead of appending to it
        selectTextOnFocus
        value={text}
      />
    </>
  );
};

interface Props {
  onPressClose: ( ) => void;
}

const HotspotSettingsSheet = ( { onPressClose }: Props ) => {
  const { t } = useTranslation( );
  const { top, bottom } = useSafeAreaInsets( );
  const { keyboardShown } = useKeyboardInfo( );
  const bottomPadding = keyboardShown
    ? 0
    : bottom;
  const saved = useStore( state => state.layout.hotspotSettings );
  const setHotspotSetting = useStore( state => state.layout.setHotspotSetting );
  const isHeatmapShown = useStore( state => state.layout.isHotspotHeatmapShown );
  const setIsHeatmapShown = useStore( state => state.layout.setIsHotspotHeatmapShown );
  // Edits stay here until the sheet closes, so the hotspot search, which
  // reruns whenever the saved settings change, runs once with all of them.
  const [drafts, setDrafts] = useState<Record<NumericSettingKey, string>>(
    ( ) => Object.fromEntries(
      FIELDS.map( field => [field.key, String( saved[field.key] )] ),
    ) as Record<NumericSettingKey, string>,
  );

  const [mode, setMode] = useState( saved.hotspotMode );

  const setDraft = ( key: NumericSettingKey, text: string ) => {
    setDrafts( prev => ( { ...prev, [key]: text } ) );
  };

  // 0 when closed, 1 when open. Fades the backdrop in place while only the card
  // slides; the modal's own slide animation would move the backdrop with it.
  const openness = useSharedValue( 0 );
  const { height: windowHeight } = useWindowDimensions( );
  const cardHeight = useSharedValue( windowHeight );
  const backdropStyle = useAnimatedStyle( ( ) => ( { opacity: openness.value } ) );
  const cardStyle = useAnimatedStyle( ( ) => ( {
    transform: [{ translateY: ( 1 - openness.value ) * cardHeight.value }],
  } ) );
  const closingRef = useRef( false );

  const animateOpen = ( ) => {
    if ( closingRef.current ) return;
    openness.set( withTiming( 1, OPEN_TIMING ) );
  };

  const saveAndClose = ( ) => {
    if ( mode !== saved.hotspotMode ) setHotspotSetting( "hotspotMode", mode );
    FIELDS.forEach( field => {
      const next = parseField( field, drafts[field.key], saved[field.key] );
      if ( next !== saved[field.key] ) setHotspotSetting( field.key, next );
    } );
    onPressClose( );
  };

  const close = ( ) => {
    if ( closingRef.current ) return;
    closingRef.current = true;
    openness.set( withTiming( 0, CLOSE_TIMING, ( ) => {
      runOnJS( saveAndClose )( );
    } ) );
  };

  // A plain modal rather than the shared bottom sheet: the sheet library
  // lifts the whole sheet by the keyboard's height, which put the header and
  // its close button under the status bar and left a blank strip above the
  // keyboard. Here the header stays put, the fields scroll beneath it, and
  // the card fits between the status bar and the keyboard.
  return (
    <Modal
      animationType="none"
      onRequestClose={close}
      onShow={animateOpen}
      transparent
      visible
    >
      <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
        <View className="flex-1 bg-black/50" />
      </Animated.View>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios"
          ? "padding"
          : undefined}
        className="flex-1 justify-end"
        style={{ paddingTop: top + 8 }}
      >
        <Pressable
          accessibilityLabel={t( "Close" )}
          accessibilityRole="button"
          className="absolute inset-0"
          onPress={close}
        />
        <Animated.View
          onLayout={event => { cardHeight.set( event.nativeEvent.layout.height ); }}
          style={[styles.card, cardStyle]}
        >
          <View
            className="bg-white rounded-t-3xl overflow-hidden shrink"
            // The home-indicator inset is only needed with the keyboard down
            style={{ paddingBottom: bottomPadding }}
          >
            <View className="pt-7 pb-3 mx-12">
              <Heading4 className="w-full text-center">
                {t( "HOTSPOT-SETTINGS" )}
              </Heading4>
            </View>
            <INatIconButton
              icon="close"
              onPress={close}
              size={19}
              className="absolute top-3.5 right-3"
              accessibilityLabel={t( "Close" )}
            />
            <ScrollView
              className="grow-0"
              keyboardShouldPersistTaps="handled"
            >
              <View className="px-7 pt-2 pb-2">
                <SwitchRow
                  classNames="mb-5"
                  label={t( "Observations-heatmap" )}
                  onValueChange={setIsHeatmapShown}
                  testID="HotspotSettingsSheet.heatmap"
                  value={isHeatmapShown}
                />
                <View className="mb-5">
                  <Body2 className="mb-2">{t( "Hotspot-mode" )}</Body2>
                  {MODES.map( option => (
                    <RadioButtonRow
                      key={option.mode}
                      checked={mode === option.mode}
                      classNames="mb-3"
                      description={option.description( t )}
                      label={option.label( t )}
                      onPress={( ) => setMode( option.mode )}
                      smallLabel
                      testID={`HotspotSettingsSheet.mode.${option.mode}`}
                      value={option.mode}
                    />
                  ) )}
                </View>
                {FIELDS.map( field => (
                  <HotspotSettingField
                    key={field.key}
                    field={field}
                    text={drafts[field.key]}
                    onChangeText={text => setDraft( field.key, text )}
                    // Show the value that will be used, e.g. the minimum for one below it
                    onBlur={( ) => setDraft(
                      field.key,
                      String( parseField( field, drafts[field.key], saved[field.key] ) ),
                    )}
                  />
                ) )}
              </View>
            </ScrollView>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

export default HotspotSettingsSheet;
