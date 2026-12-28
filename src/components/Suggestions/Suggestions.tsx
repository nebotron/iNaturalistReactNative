import type { ApiTaxon } from "api/types";
import {
  Body1,
  Heading4,
} from "components/SharedComponents";
import { ScreenShell } from "components/SharedComponents/ViewWrapper";
import { View } from "components/styledComponents";
import React, {
  useCallback, useEffect, useMemo, useRef,
} from "react";
import type { SectionListData } from "react-native";
import { SectionList } from "react-native";
import type { RealmTaxon } from "realmModels/types";
import { sharedRankWithTopSuggestionLabel } from "sharedHelpers/taxonRelationship";
import { useTranslation } from "sharedHooks";
import useSharedRanks from "sharedHooks/useSharedRanks";
import type { TopSuggestionType, UseSuggestionsSuggestion } from "sharedHooks/useSuggestions/types";

import useObservers from "./hooks/useObservers";
import Suggestion from "./Suggestion";
import SuggestionsEmpty from "./SuggestionsEmpty";
import SuggestionsFooter from "./SuggestionsFooter";
import SuggestionsHeader from "./SuggestionsHeader";

interface Props {
  detectSubject?: boolean;
  fetchRemoteTaxa?: boolean;
  genusEligibleTaxonIds?: Set<number>;
  handleSkip: ( ) => void;
  hideLocationToggleButton: boolean;
  hideSkip?: boolean;
  improveWithLocationButtonOnPress: ( ) => void;
  isLoading: boolean;
  // Identifies the observation shown; a change scrolls the list back to the top
  observationUuid?: string;
  shouldUseEvidenceLocation: boolean;
  onCropPhoto?: ( uri: string ) => void;
  // Crops the selected photo when there are no suggestions
  onCropSelectedPhoto?: ( ) => void;
  onPressPhoto: ( uri: string ) => void;
  onReorderPhotos?: ( data: { data: string[] } ) => void;
  onSelectGenus: ( suggestion: UseSuggestionsSuggestion ) => void;
  onTaxonChosen: ( taxon?: RealmTaxon | ApiTaxon ) => void;
  photoUris: string[];
  selectedPhotoUri: string;
  showImproveWithLocationButton: boolean;
  soundUri?: string;
  soundUris?: string[];
  onPressSound?: ( uri: string ) => void;
  suggestions: {
    topSuggestion: UseSuggestionsSuggestion | undefined;
    topSuggestionType: TopSuggestionType;
    otherSuggestions: UseSuggestionsSuggestion[];
  };
  toggleLocation: ( options: { showLocation: boolean } ) => void;
  toggleSuggestionsModel: ( useOfflineModel: boolean ) => void;
  useOfflineModel: boolean;
}

const Suggestions = ( {
  detectSubject,
  fetchRemoteTaxa,
  genusEligibleTaxonIds,
  handleSkip,
  hideLocationToggleButton,
  hideSkip,
  improveWithLocationButtonOnPress,
  isLoading,
  observationUuid,
  shouldUseEvidenceLocation,
  onCropPhoto,
  onCropSelectedPhoto,
  onPressPhoto,
  onReorderPhotos,
  onSelectGenus,
  onTaxonChosen,
  photoUris,
  selectedPhotoUri,
  showImproveWithLocationButton,
  soundUri,
  soundUris,
  onPressSound,
  suggestions,
  toggleLocation,
  toggleSuggestionsModel,
  useOfflineModel,
}: Props ) => {
  const { t } = useTranslation( );
  const listRef = useRef<SectionList>( null );
  // The bulk ID flow keeps this screen mounted and swaps in the next
  // observation, so the list would otherwise stay wherever the user had
  // scrolled for the previous one
  const scrolledObservationUuidRef = useRef( observationUuid );
  useEffect( ( ) => {
    if ( scrolledObservationUuidRef.current === observationUuid ) return;
    scrolledObservationUuidRef.current = observationUuid;
    listRef.current?.getScrollResponder?.( )?.scrollTo( { y: 0, animated: false } );
  }, [observationUuid] );
  const {
    otherSuggestions,
    topSuggestion,
  } = suggestions;

  const sharedRanks = useSharedRanks(
    topSuggestion?.taxon,
    otherSuggestions?.map( s => s.taxon ) ?? [],
  );

  const taxonIds = otherSuggestions?.map( s => s.taxon.id );
  // The attribution these observers appear in lives inside the same block as
  // the location toggle, so when that's hidden there's nothing to fetch for.
  const observers = useObservers( taxonIds, !hideLocationToggleButton );
  const isEmptyList = !topSuggestion && otherSuggestions?.length === 0;
  const showOfflineModelInfo = !isLoading && useOfflineModel && !isEmptyList;

  // Taps are never discarded here: TaxonResult captures the row's taxon on
  // press-in, so a list reflow mid-tap can't redirect the choice
  const renderSuggestion = useCallback( (
    // no-unused-prop-types misreads components defined at runtime
    // eslint-disable-next-line react/no-unused-prop-types
    { item: suggestion }: { item: UseSuggestionsSuggestion },
  ) => {
    const showGenusButton = genusEligibleTaxonIds?.has( suggestion.taxon.id );
    const sharedRank = sharedRanks.get( suggestion.taxon.id );
    return (
      <Suggestion
        accessibilityHint={t( "Chooses-taxon" )}
        fetchRemote={fetchRemoteTaxa}
        suggestion={suggestion}
        onTaxonChosen={onTaxonChosen}
        onSelectGenus={showGenusButton
          ? ( ) => onSelectGenus( suggestion )
          : undefined}
        relationshipLabel={sharedRank && sharedRankWithTopSuggestionLabel( sharedRank, t )}
      />
    );
  }, [
    fetchRemoteTaxa,
    genusEligibleTaxonIds,
    onSelectGenus,
    onTaxonChosen,
    sharedRanks,
    t,
  ] );

  const renderEmptyList = useMemo( ( ) => (
    <SuggestionsEmpty
      forSound={!!soundUri}
      hasTopSuggestion={!!topSuggestion}
      isLoading={isLoading}
      onTaxonChosen={onTaxonChosen}
    />
  ), [isLoading, soundUri, topSuggestion, onTaxonChosen] );

  const renderFooter = useMemo( ( ) => (
    <SuggestionsFooter
      handleSkip={handleSkip}
      hideLocationToggleButton={hideLocationToggleButton}
      hideSkip={hideSkip}
      shouldUseEvidenceLocation={shouldUseEvidenceLocation}
      observers={observers}
      onCropPhoto={onCropSelectedPhoto}
      toggleLocation={toggleLocation}
    />
  ), [
    handleSkip,
    hideLocationToggleButton,
    hideSkip,
    shouldUseEvidenceLocation,
    observers,
    onCropSelectedPhoto,
    toggleLocation,
  ] );

  const renderHeader = useMemo( ( ) => (
    <SuggestionsHeader
      detectSubject={detectSubject}
      onCropPhoto={onCropPhoto}
      onPressPhoto={onPressPhoto}
      onReorderPhotos={onReorderPhotos}
      photoUris={photoUris}
      selectedPhotoUri={selectedPhotoUri}
      soundUri={soundUri}
      soundUris={soundUris}
      onPressSound={onPressSound}
      showOfflineModelInfo={showOfflineModelInfo}
      toggleSuggestionsModel={toggleSuggestionsModel}
      improveWithLocationButtonOnPress={improveWithLocationButtonOnPress}
      showImproveWithLocationButton={showImproveWithLocationButton}
    />
  ), [
    detectSubject,
    onCropPhoto,
    onPressPhoto,
    onReorderPhotos,
    photoUris,
    selectedPhotoUri,
    soundUri,
    soundUris,
    onPressSound,
    improveWithLocationButtonOnPress,
    showImproveWithLocationButton,
    showOfflineModelInfo,
    toggleSuggestionsModel,
  ] );

  const renderSectionHeader = (
    { section }: { section: SectionListData<UseSuggestionsSuggestion | null, { title: string }> },
  ) => {
    if ( section?.data.length === 0 || isLoading ) {
      return null;
    }
    return (
      <Heading4 className="mt-6 mb-4 ml-4 bg-white">{section?.title}</Heading4>
    );
  };

  const renderTopSuggestion = ( { item }: { item: UseSuggestionsSuggestion | null } ) => {
    if ( isLoading ) { return null; }
    if ( !item ) {
      return (
        <Body1 className="mx-2 p-4 text-center text-xl">
          {t( "We-are-not-confident-enough-to-make-a-top-ID-suggestion" )}
        </Body1>
      );
    }
    const showGenusButton = genusEligibleTaxonIds?.has( item.taxon.id );
    return (
      <View className="bg-inatGreen/[.13]">
        <Suggestion
          accessibilityHint={t( "Chooses-top-taxon" )}
          fetchRemote={fetchRemoteTaxa}
          suggestion={item}
          onTaxonChosen={onTaxonChosen}
          onSelectGenus={showGenusButton
            ? ( ) => onSelectGenus( item )
            : undefined}
        />
      </View>
    );
  };

  const createSections = ( ) => {
    if ( isLoading ) {
      return [];
    }
    if ( isEmptyList ) {
      return [];
    }
    return [{
      title: t( "TOP-ID-SUGGESTION" ),
      // If there is a top suggestion we want to show it, but if there isn't
      // we will still show the section with a notice saying there's nothing
      // to show, so data can't be empty
      data: [topSuggestion || null],
      renderItem: renderTopSuggestion,
    }, {
      title: t( "OTHER-SUGGESTIONS" ),
      data: otherSuggestions,
      renderItem: renderSuggestion,
    }];
  };

  const sections = createSections( );

  return (
    <ScreenShell testID="suggestions">
      <SectionList
        ref={listRef}
        ListEmptyComponent={renderEmptyList}
        ListFooterComponent={renderFooter}
        ListHeaderComponent={renderHeader}
        renderSectionHeader={renderSectionHeader}
        sections={sections}
        stickySectionHeadersEnabled={false}
        testID="Suggestions.SectionList"
      />
    </ScreenShell>
  );
};

export default Suggestions;
