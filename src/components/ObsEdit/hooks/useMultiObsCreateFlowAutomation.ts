import {
  useIsFocused,
  useNavigation,
  useNavigationState,
  useRoute,
} from "@react-navigation/native";
import type { NoBottomTabStackScreenProps } from "navigation/types";
import { useEffect, useRef } from "react";
import type { RealmObservation } from "realmModels/types";
import hasValidCoordinates from "sharedHelpers/hasValidCoordinates";

interface Options {
  currentObservation: RealmObservation | null;
  isFetchingLocation: boolean;
}

const useMultiObsCreateFlowAutomation = ( {
  currentObservation,
  isFetchingLocation,
}: Options ) => {
  const navigation = useNavigation( );
  const isFocused = useIsFocused( );
  const { params } = useRoute<NoBottomTabStackScreenProps<"ObsEdit">["route"]>( );
  // A shared sound (e.g. a Voice Memo) arrives as an observation with no
  // photos; it should open on the new observation, not jump to taxon search.
  const fromShare = params?.lastScreen === "PhotoSharing";
  const isNewObs = !currentObservation?._created_at;
  // The observation this has already opened Suggestions or taxon search for.
  // Backing out of that screen refocuses ObsEdit with the observation still
  // unidentified, and opening it again would trap the user between the two
  // (e.g. an observation made from a saved Audio ID clip, which has no ID).
  const openedForUuid = useRef<string | undefined>( undefined );

  const isOnSuggestions = useNavigationState( state => {
    const route = state.routes[state.index];
    return route?.name === "Suggestions" || route?.name === "SuggestionsTaxonSearch";
  } );

  const identTaxon = currentObservation?.taxon;
  const hasIdentification = !!( identTaxon && identTaxon.rank_level !== 100 );
  const hasPhotos = ( currentObservation?.observationPhotos?.length ?? 0 ) > 0;
  const hasLocation = hasValidCoordinates( {
    latitude: currentObservation?.latitude,
    longitude: currentObservation?.longitude,
  } );

  useEffect( ( ) => {
    if ( !isNewObs || !isFocused || isOnSuggestions ) {
      return;
    }
    if ( isFetchingLocation || !hasLocation || hasIdentification ) {
      return;
    }
    const uuid = currentObservation?.uuid;
    if ( uuid && openedForUuid.current === uuid ) {
      return;
    }

    if ( hasPhotos ) {
      openedForUuid.current = uuid;
      navigation.push( "Suggestions", {
        entryScreen: "ObsEdit",
        lastScreen: "ObsEdit",
        hideSkip: false,
      } );
    } else if ( !fromShare ) {
      openedForUuid.current = uuid;
      navigation.navigate( "SuggestionsTaxonSearch", {
        entryScreen: "ObsEdit",
        lastScreen: "ObsEdit",
      } );
    }
  }, [
    currentObservation?.uuid,
    fromShare,
    hasIdentification,
    hasLocation,
    hasPhotos,
    isFetchingLocation,
    isFocused,
    isNewObs,
    isOnSuggestions,
    navigation,
  ] );
};

export default useMultiObsCreateFlowAutomation;
