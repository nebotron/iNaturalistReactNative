import {
  Body1,
  Body3,
  Button,
  Heading4,
  INatIcon,
  ScrollViewWrapper,
  SearchBar,
} from "components/SharedComponents";
import { Pressable, TextInput, View } from "components/styledComponents";
import type { TFunction } from "i18next";
import React, { useState } from "react";
import type { TunableKey, TunableSection } from "sharedHelpers/tunableParams";
import {
  getTunable,
  isTunableOverridden,
  resetAllTunables,
  resetTunable,
  setTunable,
  TUNABLE_PARAMS,
} from "sharedHelpers/tunableParams";
import { useTranslation } from "sharedHooks";
import colors from "styles/tailwindColors";

const sectionTitles = ( t: TFunction ): Record<TunableSection, string> => ( {
  ai: t( "Tunable-section-ai" ),
  audio: t( "Tunable-section-audio" ),
  camera: t( "Tunable-section-camera" ),
  location: t( "Tunable-section-location" ),
  uploads: t( "Tunable-section-uploads" ),
  storage: t( "Tunable-section-storage" ),
  usb: t( "Tunable-section-usb" ),
  explore: t( "Tunable-section-explore" ),
  game: t( "Tunable-section-game" ),
  interface: t( "Tunable-section-interface" ),
  diagnostics: t( "Tunable-section-diagnostics" ),
} );

const paramText = ( t: TFunction ): Record<TunableKey, [string, string]> => ( {
  aiCameraFps: [
    t( "Tunable-aiCameraFps" ),
    t( "Tunable-aiCameraFps-description" ),
  ],
  aiCameraConfidenceThreshold: [
    t( "Tunable-aiCameraConfidenceThreshold" ),
    t( "Tunable-aiCameraConfidenceThreshold-description" ),
  ],
  aiCameraStoredResults: [
    t( "Tunable-aiCameraStoredResults" ),
    t( "Tunable-aiCameraStoredResults-description" ),
  ],
  aiCameraCropRatio: [
    t( "Tunable-aiCameraCropRatio" ),
    t( "Tunable-aiCameraCropRatio-description" ),
  ],
  matchHighConfidence: [
    t( "Tunable-matchHighConfidence" ),
    t( "Tunable-matchHighConfidence-description" ),
  ],
  matchLikelyConfidence: [
    t( "Tunable-matchLikelyConfidence" ),
    t( "Tunable-matchLikelyConfidence-description" ),
  ],
  subjectCropFrameFraction: [
    t( "Tunable-subjectCropFrameFraction" ),
    t( "Tunable-subjectCropFrameFraction-description" ),
  ],
  gridSubjectMinConfidence: [
    t( "Tunable-gridSubjectMinConfidence" ),
    t( "Tunable-gridSubjectMinConfidence-description" ),
  ],
  audioIdThreshold: [
    t( "Tunable-audioIdThreshold" ),
    t( "Tunable-audioIdThreshold-description" ),
  ],
  audioIdVibrateThreshold: [
    t( "Tunable-audioIdVibrateThreshold" ),
    t( "Tunable-audioIdVibrateThreshold-description" ),
  ],
  audioIdDimAfterSeconds: [
    t( "Tunable-audioIdDimAfterSeconds" ),
    t( "Tunable-audioIdDimAfterSeconds-description" ),
  ],
  audioIdNewCallGapSeconds: [
    t( "Tunable-audioIdNewCallGapSeconds" ),
    t( "Tunable-audioIdNewCallGapSeconds-description" ),
  ],
  audioIdRealertDays: [
    t( "Tunable-audioIdRealertDays" ),
    t( "Tunable-audioIdRealertDays-description" ),
  ],
  audioIdRecentObsDays: [
    t( "Tunable-audioIdRecentObsDays" ),
    t( "Tunable-audioIdRecentObsDays-description" ),
  ],
  audioIdBirdGeoThreshold: [
    t( "Tunable-audioIdBirdGeoThreshold" ),
    t( "Tunable-audioIdBirdGeoThreshold-description" ),
  ],
  audioIdNonBirdGeoThreshold: [
    t( "Tunable-audioIdNonBirdGeoThreshold" ),
    t( "Tunable-audioIdNonBirdGeoThreshold-description" ),
  ],
  audioIdCallLogit: [
    t( "Tunable-audioIdCallLogit" ),
    t( "Tunable-audioIdCallLogit-description" ),
  ],
  audioIdCallPeakRange: [
    t( "Tunable-audioIdCallPeakRange" ),
    t( "Tunable-audioIdCallPeakRange-description" ),
  ],
  audioIdCallGapSeconds: [
    t( "Tunable-audioIdCallGapSeconds" ),
    t( "Tunable-audioIdCallGapSeconds-description" ),
  ],
  audioIdCallPaddingBins: [
    t( "Tunable-audioIdCallPaddingBins" ),
    t( "Tunable-audioIdCallPaddingBins-description" ),
  ],
  audioIdMinCallSeconds: [
    t( "Tunable-audioIdMinCallSeconds" ),
    t( "Tunable-audioIdMinCallSeconds-description" ),
  ],
  maxPhotosPerObservation: [
    t( "Tunable-maxPhotosPerObservation" ),
    t( "Tunable-maxPhotosPerObservation-description" ),
  ],
  maxPhotoInspectZoom: [
    t( "Tunable-maxPhotoInspectZoom" ),
    t( "Tunable-maxPhotoInspectZoom-description" ),
  ],
  targetLocationAccuracyM: [
    t( "Tunable-targetLocationAccuracyM" ),
    t( "Tunable-targetLocationAccuracyM-description" ),
  ],
  locationAccuracyDeadlineSeconds: [
    t( "Tunable-locationAccuracyDeadlineSeconds" ),
    t( "Tunable-locationAccuracyDeadlineSeconds-description" ),
  ],
  locationHistoryDistanceM: [
    t( "Tunable-locationHistoryDistanceM" ),
    t( "Tunable-locationHistoryDistanceM-description" ),
  ],
  locationHistoryIntervalMinutes: [
    t( "Tunable-locationHistoryIntervalMinutes" ),
    t( "Tunable-locationHistoryIntervalMinutes-description" ),
  ],
  locationMatchMaxGapHours: [
    t( "Tunable-locationMatchMaxGapHours" ),
    t( "Tunable-locationMatchMaxGapHours-description" ),
  ],
  locationHistoryMaxAccuracyM: [
    t( "Tunable-locationHistoryMaxAccuracyM" ),
    t( "Tunable-locationHistoryMaxAccuracyM-description" ),
  ],
  defaultObsLocationAccuracyM: [
    t( "Tunable-defaultObsLocationAccuracyM" ),
    t( "Tunable-defaultObsLocationAccuracyM-description" ),
  ],
  maxConcurrentUploads: [
    t( "Tunable-maxConcurrentUploads" ),
    t( "Tunable-maxConcurrentUploads-description" ),
  ],
  uploadMaxDimension: [
    t( "Tunable-uploadMaxDimension" ),
    t( "Tunable-uploadMaxDimension-description" ),
  ],
  jsHeapSampleKB: [
    t( "Tunable-jsHeapSampleKB" ),
    t( "Tunable-jsHeapSampleKB-description" ),
  ],
  jsHeapSampleMinutes: [
    t( "Tunable-jsHeapSampleMinutes" ),
    t( "Tunable-jsHeapSampleMinutes-description" ),
  ],
  jsHeapPauseMinutes: [
    t( "Tunable-jsHeapPauseMinutes" ),
    t( "Tunable-jsHeapPauseMinutes-description" ),
  ],
  nativeHeapSampleEvery: [
    t( "Tunable-nativeHeapSampleEvery" ),
    t( "Tunable-nativeHeapSampleEvery-description" ),
  ],
  uploadMaxMb: [
    t( "Tunable-uploadMaxMb" ),
    t( "Tunable-uploadMaxMb-description" ),
  ],
  uploadMaxRetries: [
    t( "Tunable-uploadMaxRetries" ),
    t( "Tunable-uploadMaxRetries-description" ),
  ],
  uploadTimeoutMinutes: [
    t( "Tunable-uploadTimeoutMinutes" ),
    t( "Tunable-uploadTimeoutMinutes-description" ),
  ],
  importSectionGapMinutes: [
    t( "Tunable-importSectionGapMinutes" ),
    t( "Tunable-importSectionGapMinutes-description" ),
  ],
  importMaxSectionSize: [
    t( "Tunable-importMaxSectionSize" ),
    t( "Tunable-importMaxSectionSize-description" ),
  ],
  mediaCacheDays: [
    t( "Tunable-mediaCacheDays" ),
    t( "Tunable-mediaCacheDays-description" ),
  ],
  remoteImageCacheMb: [
    t( "Tunable-remoteImageCacheMb" ),
    t( "Tunable-remoteImageCacheMb-description" ),
  ],
  decodedImageCacheMb: [
    t( "Tunable-decodedImageCacheMb" ),
    t( "Tunable-decodedImageCacheMb-description" ),
  ],
  cropPreloadAhead: [
    t( "Tunable-cropPreloadAhead" ),
    t( "Tunable-cropPreloadAhead-description" ),
  ],
  cropSourcesCacheMb: [
    t( "Tunable-cropSourcesCacheMb" ),
    t( "Tunable-cropSourcesCacheMb-description" ),
  ],
  syncedPhotoFolderMaxGb: [
    t( "Tunable-syncedPhotoFolderMaxGb" ),
    t( "Tunable-syncedPhotoFolderMaxGb-description" ),
  ],
  usbStagingRetentionDays: [
    t( "Tunable-usbStagingRetentionDays" ),
    t( "Tunable-usbStagingRetentionDays-description" ),
  ],
  placeSearchMaxSuggestions: [
    t( "Tunable-placeSearchMaxSuggestions" ),
    t( "Tunable-placeSearchMaxSuggestions-description" ),
  ],
  identifyPhotoPrefetchAhead: [
    t( "Tunable-identifyPhotoPrefetchAhead" ),
    t( "Tunable-identifyPhotoPrefetchAhead-description" ),
  ],
  subjectDetectionConcurrency: [
    t( "Tunable-subjectDetectionConcurrency" ),
    t( "Tunable-subjectDetectionConcurrency-description" ),
  ],
  gamePoolSize: [
    t( "Tunable-gamePoolSize" ),
    t( "Tunable-gamePoolSize-description" ),
  ],
  gameLookalikeRadiusKm: [
    t( "Tunable-gameLookalikeRadiusKm" ),
    t( "Tunable-gameLookalikeRadiusKm-description" ),
  ],
  advancedModeOnboardingObservations: [
    t( "Tunable-advancedModeOnboardingObservations" ),
    t( "Tunable-advancedModeOnboardingObservations-description" ),
  ],
  autoAdvancedModeObservations: [
    t( "Tunable-autoAdvancedModeObservations" ),
    t( "Tunable-autoAdvancedModeObservations-description" ),
  ],
} );

interface RowProps {
  paramKey: TunableKey;
  label: string;
  description: string;
}

const TunableRow = ( { paramKey, label, description }: RowProps ) => {
  const { t } = useTranslation( );
  const param = TUNABLE_PARAMS[paramKey];
  const [text, setText] = useState( String( getTunable( paramKey ) ) );
  const [overridden, setOverridden] = useState( isTunableOverridden( paramKey ) );

  const commit = ( ) => {
    const value = Number( text );
    if ( text.trim( ) === "" || !Number.isFinite( value ) ) {
      resetTunable( paramKey );
    } else {
      setTunable( paramKey, value );
    }
    setText( String( getTunable( paramKey ) ) );
    setOverridden( isTunableOverridden( paramKey ) );
  };

  return (
    <View className="mt-[20px]">
      <Body1>{label}</Body1>
      <Body3 className="mt-1">{description}</Body3>
      <TextInput
        accessibilityLabel={label}
        className={`border h-10 rounded-xl px-3 mt-2 text-base ${overridden
          ? "border-inatGreen"
          : "border-lightGray"}`}
        keyboardType="numbers-and-punctuation"
        onBlur={commit}
        onChangeText={setText}
        onSubmitEditing={commit}
        placeholder={String( param.default )}
        placeholderTextColor={colors.darkGray}
        returnKeyType="done"
        value={text}
      />
      <Body3 className="mt-1 text-darkGray">
        {t( "Tunable-default-and-range", {
          default: param.default,
          min: param.min,
          max: param.max,
        } )}
      </Body3>
    </View>
  );
};

// Every whitespace-separated term must appear in the label, description, or key
const matchesSearch = ( haystack: string, query: string ) => query
  .toLocaleLowerCase( )
  .split( /\s+/ )
  .filter( Boolean )
  .every( term => haystack.includes( term ) );

const TunableParams = ( ) => {
  const { t } = useTranslation( );
  // Remounts every row so they re-read their values after a reset
  const [resetCount, setResetCount] = useState( 0 );
  const [query, setQuery] = useState( "" );
  // Sections start collapsed; a search shows every matching section expanded
  const [openSections, setOpenSections] = useState<Set<TunableSection>>( new Set( ) );
  const titles = sectionTitles( t );
  const text = paramText( t );
  const searching = query.trim( ) !== "";
  const keys = ( Object.keys( TUNABLE_PARAMS ) as TunableKey[] ).filter( key => matchesSearch(
    `${text[key][0]} ${text[key][1]} ${key}`.toLocaleLowerCase( ),
    query,
  ) );
  const sections = ( Object.keys( titles ) as TunableSection[] )
    .filter( section => keys.some( key => TUNABLE_PARAMS[key].section === section ) );

  const toggleSection = ( section: TunableSection ) => {
    setOpenSections( current => {
      const next = new Set( current );
      if ( next.has( section ) ) {
        next.delete( section );
      } else {
        next.add( section );
      }
      return next;
    } );
  };

  return (
    <View className="flex-1 bg-white">
      <View className="px-4 pt-4">
        <SearchBar
          accessibilityLabel={t( "Search-parameters" )}
          autoFocus={false}
          clearSearch={( ) => setQuery( "" )}
          handleTextChange={setQuery}
          placeholder={t( "Search-parameters" )}
          testID="TunableParams.search"
          value={query}
        />
      </View>
      <ScrollViewWrapper>
        <View className="p-4 pb-[40px]" key={resetCount}>
          <Body3>{t( "Tunable-parameters-restart-note" )}</Body3>
          <Button
            className="mt-[15px]"
            level="neutral"
            text={t( "RESET-ALL-TO-DEFAULTS" )}
            onPress={( ) => {
              resetAllTunables( );
              setResetCount( count => count + 1 );
            }}
          />
          {sections.length === 0 && (
            <Body1 className="mt-[30px] text-center">
              {t( "No-parameters-match-search" )}
            </Body1>
          )}
          {sections.map( section => {
            const isOpen = searching || openSections.has( section );
            return (
              <View key={section} className="mt-[30px]">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={titles[section]}
                  accessibilityHint={t( "Toggles-the-section-open-or-closed" )}
                  accessibilityState={{ expanded: isOpen }}
                  className="flex-row items-center justify-between"
                  disabled={searching}
                  onPress={( ) => toggleSection( section )}
                  testID={`TunableParams.section.${section}`}
                >
                  <Heading4>{titles[section]}</Heading4>
                  <INatIcon
                    name={isOpen
                      ? "caret-down"
                      : "caret-up"}
                    size={12}
                  />
                </Pressable>
                {isOpen && keys
                  .filter( key => TUNABLE_PARAMS[key].section === section )
                  .map( key => (
                    <TunableRow
                      key={key}
                      paramKey={key}
                      label={text[key][0]}
                      description={text[key][1]}
                    />
                  ) )}
              </View>
            );
          } )}
        </View>
      </ScrollViewWrapper>
    </View>
  );
};

export default TunableParams;
