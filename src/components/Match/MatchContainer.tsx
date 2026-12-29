import NetInfo, { useNetInfo } from "@react-native-community/netinfo";
import { useNavigation } from "@react-navigation/native";
import type { ApiPhoto, ApiSuggestion, ApiTaxon } from "api/types";
import { BottomInsetViewWrapper } from "components/SharedComponents/ViewWrapper";
import flattenUploadParams from "components/Suggestions/helpers/flattenUploadParams";
import {
  FETCH_STATUSES,
} from "components/Suggestions/SuggestionsContainer";
import isEqual from "lodash/isEqual";
import orderBy from "lodash/orderBy";
import type {
  NoBottomTabStackScreenProps,
  SharedStackParamList,
  TabStackScreenProps,
} from "navigation/types";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback,
  useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState,
} from "react";
import type { ScrollView } from "react-native";
import Photo from "realmModels/Photo";
import type { RealmPhoto, RealmTaxon } from "realmModels/types";
import { isCaptive, usesLocationByDefault } from "sharedHelpers/captive";
import fetchPlaceName from "sharedHelpers/fetchPlaceName";
import saveObservation from "sharedHelpers/saveObservation";
import shouldFetchObservationLocation from "sharedHelpers/shouldFetchObservationLocation";
import shouldPromptDeleteOriginalPhotos from "sharedHelpers/shouldPromptDeleteOriginalPhotos";
import {
  useCurrentUser,
  useExitObservationFlow,
  useLocationPermission,
  useNavigateToObsEdit,
  useSuggestions,
} from "sharedHooks";
import useFeatureFlag from "sharedHooks/useFeatureFlag";
import useObservationLocation from "sharedHooks/useObservationLocation";
import {
  internalUseSuggestionsInitialSuggestions,
} from "sharedHooks/useSuggestions/filterSuggestions";
import { FeatureFlag } from "stores/createFeatureFlagSlice";
import { FIREBASE_TRACE_ATTRIBUTES, FIREBASE_TRACES } from "stores/createFirebaseTraceSlice";
import { UPLOAD_IN_PROGRESS } from "stores/createUploadObservationsSlice";
import useStore from "stores/useStore";

import tryToReplaceWithLocalTaxon from "./helpers/tryToReplaceWithLocalTaxon";
import Match from "./Match";
import PreMatchLoadingScreen from "./PreMatchLoadingScreen";
import deriveMatchState, {
  getMissingData,
  hasMissingData,
  toMatchV2Observation,
} from "./V2/deriveMatchState";
import { MatchV2Provider } from "./V2/MatchV2Context";
import MatchV2Screen from "./V2/MatchV2Screen";
import type { MatchV2Actions, OpenTaxonDetailsOptions } from "./V2/types";
import useMatchV2Data from "./V2/useMatchV2Data";

interface ImageParamsType {
  uri?: string;
  image: {
    uri: string;
    name: string;
    type: string;
  };
  lat?: number;
  lng?: number;
}

interface State {
  onlineFetchStatus: FETCH_STATUSES;
  offlineFetchStatus: FETCH_STATUSES;
  scoreImageParams: ImageParamsType | null;
  queryKey: ( string | { shouldUseEvidenceLocation: boolean } )[];
  shouldUseEvidenceLocation: boolean;
}

export type MatchButtonAction = "save" | "discard";

type Action =
  | { type: "SET_UPLOAD_PARAMS"; scoreImageParams: ImageParamsType }
  | { type: "SET_ONLINE_FETCH_STATUS"; onlineFetchStatus: FETCH_STATUSES }
  | { type: "SET_OFFLINE_FETCH_STATUS"; offlineFetchStatus: FETCH_STATUSES }
  | { type: "SET_LOCATION"; scoreImageParams: ImageParamsType; shouldUseEvidenceLocation: boolean }
  | { type: "SET_EDITED_PHOTO"; scoreImageParams: ImageParamsType };

const getQueryKey = ( selectedPhotoUri: string, shouldUseEvidenceLocation: boolean ) => [
  "scoreImage",
  selectedPhotoUri,
  { shouldUseEvidenceLocation },
];

const initialState: State = {
  onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
  offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
  scoreImageParams: null,
  queryKey: [],
  shouldUseEvidenceLocation: false,
};

const reducer = ( state: State, action: Action ): State => {
  switch ( action.type ) {
    case "SET_UPLOAD_PARAMS":
      return {
        ...state,
        scoreImageParams: action.scoreImageParams,
        queryKey: getQueryKey( action.scoreImageParams.image.uri, state.shouldUseEvidenceLocation ),
      };
    case "SET_ONLINE_FETCH_STATUS":
      return {
        ...state,
        onlineFetchStatus: action.onlineFetchStatus,
      };
    case "SET_OFFLINE_FETCH_STATUS":
      return {
        ...state,
        offlineFetchStatus: action.offlineFetchStatus,
      };
    case "SET_LOCATION":
      return {
        ...state,
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
        offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
        scoreImageParams: action.scoreImageParams,
        shouldUseEvidenceLocation: action.shouldUseEvidenceLocation,
        queryKey: getQueryKey(
          action.scoreImageParams.image.uri,
          action.shouldUseEvidenceLocation,
        ),
      };
    case "SET_EDITED_PHOTO":
      return {
        ...state,
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
        offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
        scoreImageParams: action.scoreImageParams,
        queryKey: getQueryKey( action.scoreImageParams.image.uri, state.shouldUseEvidenceLocation ),
      };
    default:
      throw new Error( );
  }
};
const { useRealm } = RealmContext;

const MatchContainer = ( ) => {
  const hasLoadedRef = useRef( false );
  const scrollRef = useRef<ScrollView>( null );
  const currentObservation = useStore( state => state.currentObservation );
  const getCurrentObservation = useStore( state => state.getCurrentObservation );
  const cameraRollUris = useStore( state => state.cameraRollUris );
  const updateObservationKeys = useStore( state => state.updateObservationKeys );
  const replacePhotoInObservation = useStore( state => state.replacePhotoInObservation );
  const addToUploadQueue = useStore( state => state.addToUploadQueue );
  const addTotalToolbarIncrements = useStore( state => state.addTotalToolbarIncrements );
  const setStartUploadObservations = useStore( state => state.setStartUploadObservations );
  const currentUser = useCurrentUser( );
  const photoEditingEnabled = useFeatureFlag( FeatureFlag.PhotoEditingEnabled );
  const matchV2Enabled = useFeatureFlag( FeatureFlag.MatchV2Enabled );
  const navigateToObsEdit = useNavigateToObsEdit( );
  const navigation = useNavigation<
    NoBottomTabStackScreenProps<"Match">["navigation"] &
    TabStackScreenProps<"Match">["navigation"]
  >( );

  const {
    hasPermissions,
    renderPermissionsGate,
    requestPermissions,
  } = useLocationPermission( );

  const obsPhotos = currentObservation?.observationPhotos;

  const observationPhoto = obsPhotos?.[0]?.photo?.url
    || obsPhotos?.[0]?.photo?.localFilePath;
  // While the first photo has edits waiting for the media viewer to close,
  // keep identifying the photo as it was, so suggestions don't change behind
  // the viewer. Closing the viewer identifies the edited photo
  const [photoBeforeEdits, setPhotoBeforeEdits] = useState<string>( );
  const photoToIdentify = photoBeforeEdits || observationPhoto;

  const realm = useRealm( );
  const exitObservationFlow = useExitObservationFlow( {
    skipStoreReset: true,
  } );

  const { isConnected } = useNetInfo( );

  const [iconicTaxon, setIconicTaxon] = useState<RealmTaxon>( );
  const [explicitTaxon, setExplicitTaxon] = useState<ApiTaxon | RealmTaxon | undefined>( );
  const [identificationFromVision, setIdentificationFromVision] = useState( false );
  const [currentUserLocation, setCurrentUserLocation] = useState<{
    latitude?: number;
    longitude?: number;
  } | null>( null );

  const [state, dispatch] = useReducer( reducer, {
    ...initialState,
    shouldUseEvidenceLocation: usesLocationByDefault( currentObservation ),
  } );

  const stopFirebaseTrace = useStore( state => state.stopFirebaseTrace );

  const {
    scoreImageParams,
    onlineFetchStatus,
    offlineFetchStatus,
    queryKey,
    shouldUseEvidenceLocation,
  } = state;

  const shouldFetchOnlineSuggestions = ( hasPermissions !== undefined )
      && onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_LOADING;

  const onlineSuggestionsAttempted
     = onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_ONLINE_FETCHED
      || onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_ONLINE_ERROR
      || onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED;

  const onFetchError = useCallback(
    ( { isOnline }: { isOnline: boolean } ) => {
      if ( isOnline ) {
        dispatch( {
          type: "SET_ONLINE_FETCH_STATUS",
          onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_ERROR,
        } );
      } else {
        dispatch( {
          type: "SET_OFFLINE_FETCH_STATUS",
          offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_OFFLINE_ERROR,
        } );
        // If offline is finished, and online still in loading state it means it never started
        if ( onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_LOADING ) {
          dispatch( {
            type: "SET_ONLINE_FETCH_STATUS",
            onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED,
          } );
        }
      }
    },
    [onlineFetchStatus],
  );

  const onFetched = useCallback(
    ( { isOnline }: { isOnline: boolean } ) => {
      if ( isOnline ) {
        dispatch( {
          type: "SET_ONLINE_FETCH_STATUS",
          onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_FETCHED,
        } );
        // Currently we start offline only when online has an error, so
        // we can register offline as skipped if online is successful
        dispatch( {
          type: "SET_OFFLINE_FETCH_STATUS",
          offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_OFFLINE_SKIPPED,
        } );
      } else {
        dispatch( {
          type: "SET_OFFLINE_FETCH_STATUS",
          offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_OFFLINE_FETCHED,
        } );
        // If offline is finished, and online still in loading state it means it never started
        if ( onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_LOADING ) {
          dispatch( {
            type: "SET_ONLINE_FETCH_STATUS",
            onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED,
          } );
        }
      }
    },
    [onlineFetchStatus],
  );

  const {
    suggestions,
    usingOfflineSuggestions,
    tryOfflineSuggestions,
    refetchSuggestions,
  } = useSuggestions( photoToIdentify, {
    shouldFetchOnlineSuggestions,
    onFetchError,
    onFetched,
    scoreImageParams,
    queryKey,
    onlineSuggestionsAttempted,
  } );

  const [hasRefetchedSuggestions, setHasRefetchedSuggestions] = useState( false );
  const [selectedSuggestionId, setSelectedSuggestionId] = useState<number | undefined>( undefined );

  // Picked in taxon search (MOB-2020). Held from SAVE on, because saving a
  // group writes the same keys
  const [pickAtSave, setPickAtSave] = useState<{ taxon?: RealmTaxon }>( );
  const pickInStore = matchV2Enabled
    && currentObservation?.owners_identification_from_vision === false
    ? currentObservation.taxon
    : undefined;
  const userSelectedTaxon = pickAtSave
    ? pickAtSave.taxon
    : pickInStore;
  const userSelectedTaxonId = userSelectedTaxon?.id;

  const orderedSuggestions = useMemo( () => {
    if ( !suggestions || suggestions.length === 0 ) return [];

    const orderedList = [...suggestions.otherSuggestions];
    if ( suggestions?.topSuggestion ) {
      orderedList.unshift( suggestions.topSuggestion );
    }

    return orderBy(
      orderedList,
      suggestion => suggestion.combined_score,
      ["desc"],
    );
  }, [suggestions] );

  const topSuggestion = useMemo( () => {
    if ( selectedSuggestionId ) {
      return orderedSuggestions.find( s => s.taxon.id === selectedSuggestionId );
    }
    // topSuggestion is already a confident score or a common ancestor. With
    // neither, V2 shows the top result as the match until Product's designs for
    // a not-confident result land. Remove this to restore V2's no-ID handling
    if ( matchV2Enabled ) return suggestions?.topSuggestion ?? orderedSuggestions[0];
    return suggestions?.topSuggestion;
  }, [suggestions, orderedSuggestions, selectedSuggestionId, matchV2Enabled] );

  const scrollToTop = useCallback( () => {
    if ( scrollRef.current ) {
      scrollRef.current.scrollTo( { y: 0, animated: true } );
    }
  }, [] );

  const [needLocation, setNeedLocation] = useState(
    () => shouldFetchObservationLocation( currentObservation ),
  );
  const shouldFetchLocation = !!( hasPermissions && needLocation );

  const {
    isFetchingLocation,
    userLocation,
  } = useObservationLocation( { shouldFetchLocation } );

  const navToLocationPicker = useCallback( ( ) => {
    navigation.navigate( "LocationPicker" );
  }, [navigation] );

  const latitude = currentObservation?.latitude;
  const longitude = currentObservation?.longitude;
  const hasLocation = !!( latitude && longitude );
  const captive = isCaptive( currentObservation );

  const handleAddLocationPressed = ( ) => {
    if ( !hasLocation && !hasPermissions ) {
      requestPermissions();
    } else {
      navToLocationPicker();
    }
  };

  const getCurrentUserPlaceName = useCallback( async () => {
    if ( currentUserLocation?.latitude ) {
      const placeGuess
      = await fetchPlaceName( currentUserLocation?.latitude, currentUserLocation?.longitude );
      if ( placeGuess ) {
        updateObservationKeys( { place_guess: placeGuess } );
      }
    }
  }, [currentUserLocation, updateObservationKeys] );

  const handleRefetchSuggestions = useCallback( ( location: {
    latitude?: number;
    longitude?: number;
  } ) => {
    const newScoreImageParams = {
      ...scoreImageParams,
      lat: location?.latitude,
      lng: location?.longitude,
    };
    dispatch( {
      type: "SET_LOCATION",
      shouldUseEvidenceLocation: true,
      scoreImageParams: newScoreImageParams,
    } );
    refetchSuggestions();
    setHasRefetchedSuggestions( true );
    // // Scroll to top of the screen
    scrollToTop( );
  }, [
    refetchSuggestions,
    scoreImageParams,
    scrollToTop,
  ] );

  useEffect( () => {
    if ( !scoreImageParams ) return;
    if ( userLocation === currentUserLocation ) return;
    if ( !userLocation?.latitude ) return;

    setCurrentUserLocation( userLocation );
    updateObservationKeys( userLocation );

    getCurrentUserPlaceName();

    if ( !hasRefetchedSuggestions && suggestions && !captive ) {
      handleRefetchSuggestions( userLocation );
    }
  }, [
    userLocation,
    currentUserLocation,
    captive,
    scoreImageParams,
    suggestions,
    hasRefetchedSuggestions,
    updateObservationKeys,
    getCurrentUserPlaceName,
    handleRefetchSuggestions,
  ] );

  const chooseAlternative = useCallback( ( taxonIdChosen: number ) => {
    setSelectedSuggestionId( taxonIdChosen );
    if ( userSelectedTaxonId !== undefined ) {
      updateObservationKeys( {
        owners_identification_from_vision: null,
        taxon: undefined,
      } );
    }
    scrollToTop( );
  }, [scrollToTop, updateObservationKeys, userSelectedTaxonId] );

  useEffect( ( ) => {
    if ( userSelectedTaxonId !== undefined ) scrollToTop( );
  }, [scrollToTop, userSelectedTaxonId] );

  const onSuggestionChosen = useCallback( ( selection: ApiSuggestion ) => {
    setSelectedSuggestionId( selection.taxon.id );
    setExplicitTaxon( selection.taxon );
    setIdentificationFromVision( true );
    scrollToTop( );
  }, [scrollToTop] );

  const onIconicTaxonChosen = useCallback( ( chosenTaxon: RealmTaxon ) => {
    setIconicTaxon( chosenTaxon );
    setExplicitTaxon( chosenTaxon );
    setIdentificationFromVision( false );
    setSelectedSuggestionId( undefined );
    scrollToTop( );
  }, [scrollToTop] );

  const createUploadParams = useCallback( async ( uri: string, showLocation: boolean ) => {
    const newImageParams = await flattenUploadParams( uri );
    if ( showLocation && currentObservation?.latitude ) {
      newImageParams.lat = currentObservation?.latitude;
      newImageParams.lng = currentObservation?.longitude;
    }
    return newImageParams;
  }, [
    currentObservation,
  ] );

  const setImageParams = useCallback( async ( ) => {
    if ( !observationPhoto ) {
      // Nothing to identify, e.g. a sound with no photo
      dispatch( {
        type: "SET_ONLINE_FETCH_STATUS",
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED,
      } );
      dispatch( {
        type: "SET_OFFLINE_FETCH_STATUS",
        offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_OFFLINE_SKIPPED,
      } );
      return;
    }
    if ( isConnected === false ) {
      // Skip online suggestions; try offline model for local photos
      dispatch( {
        type: "SET_ONLINE_FETCH_STATUS",
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED,
      } );
      if ( !observationPhoto.includes( "https://" ) ) {
        const newImageParams = await createUploadParams(
          observationPhoto,
          shouldUseEvidenceLocation,
        );
        dispatch( { type: "SET_UPLOAD_PARAMS", scoreImageParams: newImageParams } );
      } else {
        dispatch( {
          type: "SET_OFFLINE_FETCH_STATUS",
          offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_OFFLINE_SKIPPED,
        } );
      }
      return;
    }
    const newImageParams = await createUploadParams( observationPhoto, shouldUseEvidenceLocation );
    dispatch( { type: "SET_UPLOAD_PARAMS", scoreImageParams: newImageParams } );
  }, [
    createUploadParams,
    isConnected,
    observationPhoto,
    shouldUseEvidenceLocation,
  ] );

  // Edited copies replace the originals in the observation. Only the first
  // photo is identified, so only its edits need new suggestions
  const editPhotoInViewer = useCallback( ( uri: string, newLocalFilePath: string ) => {
    const firstPhotoUri = Photo.getLocalPhotoUri( obsPhotos?.[0]?.photo?.localFilePath );
    if ( uri === firstPhotoUri ) {
      setPhotoBeforeEdits( photo => photo || observationPhoto );
    }
    replacePhotoInObservation( uri, newLocalFilePath );
  }, [obsPhotos, observationPhoto, replacePhotoInObservation] );

  const identifyEditedPhoto = useCallback( async ( ) => {
    if ( !photoBeforeEdits || !observationPhoto ) return;
    const newImageParams = await createUploadParams( observationPhoto, shouldUseEvidenceLocation );
    dispatch( { type: "SET_EDITED_PHOTO", scoreImageParams: newImageParams } );
    setPhotoBeforeEdits( undefined );
    // The chosen suggestion was for the photo before it was edited
    setSelectedSuggestionId( undefined );
  }, [
    createUploadParams,
    observationPhoto,
    photoBeforeEdits,
    shouldUseEvidenceLocation,
  ] );

  useEffect( ( ) => {
    if ( !hasLoadedRef.current
      // TODO: part of MOB-1081, see `internalUseSuggestionsInitialSuggestions`
      // we shouldn't rely on implementation internals to consumer drive state
      && isEqual( internalUseSuggestionsInitialSuggestions, suggestions )
    ) {
      hasLoadedRef.current = true;
      setImageParams( );
    }
  }, [setImageParams, suggestions] );

  const taxon = topSuggestion?.taxon;
  const taxonId = taxon?.id;

  // not the prettiest code; trying to be consistent about showing common name
  // and taxon photo for offline suggestions in AICamera and otherSuggestions
  // without relying on the useTaxon hook which only deals with one taxon at a time
  const topSuggestionInRealm = realm.objects( "Taxon" ).filtered( "id IN $0", [taxonId] );
  const topSuggestionWithLocalTaxon = tryToReplaceWithLocalTaxon(
    topSuggestionInRealm,
    topSuggestion,
  );

  const suggestionsLoading = tryOfflineSuggestions
    ? offlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_LOADING
    : onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_LOADING;

  useEffect( ( ) => {
    if (
      onlineSuggestionsAttempted
      && !suggestionsLoading
    ) {
      // This should capture a case where online and offline have had a chance to load
      stopFirebaseTrace(
        FIREBASE_TRACES.AI_CAMERA_TO_MATCH,
        { [FIREBASE_TRACE_ATTRIBUTES.ONLINE]: `${!usingOfflineSuggestions}` },
      );
    }
  }, [
    onlineSuggestionsAttempted,
    suggestionsLoading,
    stopFirebaseTrace,
    usingOfflineSuggestions,
  ] );

  // Remove the top suggestion from the list of other suggestions
  const otherSuggestions = orderedSuggestions
    .filter( suggestion => suggestion.taxon.id !== taxonId );

  const openTaxonDetails = ( options?: OpenTaxonDetailsOptions ) => {
    const photo = options?.photo;
    const navParams: SharedStackParamList["TaxonDetails"] = { id: options?.taxonId ?? taxonId };
    if ( options?.usesVision !== undefined ) {
      navParams.usesVision = options.usesVision;
    }
    if ( !photo?.isRepresentativeButOtherTaxon ) {
      navParams.firstPhotoID = photo?.id;
    } else {
      navParams.representativePhoto = photo;
    }
    navigation.push( "TaxonDetails", navParams );
  };

  const navToTaxonDetails = ( photo?: ApiPhoto | RealmPhoto ) => openTaxonDetails( { photo } );

  const handleSaveOrDiscardPress = async ( action: MatchButtonAction ) => {
    if ( action === "save" ) {
      if ( matchV2Enabled ) {
        // V2 saves the pick, or else the match it shows as an AI ID, or the
        // group picked when there was neither
        setPickAtSave( { taxon: userSelectedTaxon } );
        updateObservationKeys( {
          taxon: userSelectedTaxon || taxon || iconicTaxon,
          owners_identification_from_vision: !userSelectedTaxon && !!taxon,
        } );
      } else if ( explicitTaxon ) {
        updateObservationKeys( {
          taxon: explicitTaxon,
          owners_identification_from_vision: identificationFromVision,
        } );
      }
      const savedObservation = await saveObservation(
        getCurrentObservation( ),
        cameraRollUris,
        realm,
        { locationInBackground: true },
      );
      // Same rule as sync: skip observations missing a date or location
      const shouldUpload = !!currentUser
        && isConnected === true
        && !!savedObservation
        && !savedObservation.missingBasics( );
      if ( shouldUpload ) {
        addTotalToolbarIncrements( savedObservation );
        addToUploadQueue( savedObservation.uuid );
        // If an upload is already running, add this observation to its queue instead
        // of restarting it
        if ( useStore.getState( ).uploadStatus !== UPLOAD_IN_PROGRESS ) {
          setStartUploadObservations( );
        }
      }
    }
    exitObservationFlow( {
      promptDeleteOriginalPhotos: action === "save" && shouldPromptDeleteOriginalPhotos( ),
    } );
  };

  const taxonIds = otherSuggestions?.map( suggestion => suggestion.taxon.id );
  const localTaxa = realm.objects( "Taxon" ).filtered( "id IN $0", taxonIds );

  // show local taxon photos in additional suggestions list if they're available
  const suggestionsWithLocalTaxonPhotos = otherSuggestions
    .map( suggestion => tryToReplaceWithLocalTaxon( localTaxa, suggestion ) );

  const matchV2Observation = useMemo(
    ( ) => ( currentObservation
      ? toMatchV2Observation( currentObservation )
      : null ),
    [currentObservation],
  );

  // Whether data was missing when the result first appeared, kept for the
  // rest of the visit
  const [startedWithMissingData, setStartedWithMissingData] = useState<boolean>( );
  if ( startedWithMissingData === undefined && !suggestionsLoading && matchV2Observation ) {
    setStartedWithMissingData( hasMissingData( getMissingData( matchV2Observation ) ) );
  }

  // The connection when the result first appeared, then at each retry. Held
  // in between so a flapping connection doesn't reshuffle the modules; the
  // person taps retry to refresh (MOB-2043)
  const [offlineAtLastLoad, setOfflineAtLastLoad] = useState<boolean>( );
  if ( offlineAtLastLoad === undefined && !suggestionsLoading ) {
    setOfflineAtLastLoad( isConnected === false );
  }

  const matchV2State = matchV2Observation && deriveMatchState( {
    observation: matchV2Observation,
    match: topSuggestionWithLocalTaxon,
    otherMatches: suggestionsWithLocalTaxonPhotos,
    userSelectedTaxon,
    selectedIconicTaxon: iconicTaxon,
    isLoading: suggestionsLoading,
    isOffline: offlineAtLastLoad ?? isConnected === false,
    usingOfflineSuggestions,
    serverFailed: onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_ONLINE_ERROR,
    isFetchingLocation,
    startedWithMissingData: !!startedWithMissingData,
  } );
  const { data: matchV2Data, refetch: refetchMatchV2Data } = useMatchV2Data(
    ( matchV2Enabled && matchV2State ) || undefined,
  );

  // What V1 passes to ObsEdit from each layout: the match, the group when
  // there were no results at all, and nothing for an unconfident list
  const taxonForObsEdit = topSuggestion
    ? taxon
    : ( otherSuggestions.length === 0 && iconicTaxon ) || undefined;

  const notBuiltYet = ( ) => undefined;
  const matchV2Actions: MatchV2Actions = {
    save: ( ) => handleSaveOrDiscardPress( "save" ),
    discard: ( ) => { handleSaveOrDiscardPress( "discard" ); },
    goBack: ( ) => navigation.goBack( ),
    editObservation: ( ) => {
      if ( currentObservation ) {
        navigateToObsEdit(
          currentObservation,
          "Match",
          userSelectedTaxon
            ? undefined
            : taxonForObsEdit,
        );
      }
    },
    chooseAlternative,
    selectIconicTaxon: setIconicTaxon,
    openTaxonDetails,
    addLocation: handleAddLocationPressed,
    openLocationPicker: navToLocationPicker,
    openTaxonSearch: ( ) => navigation.navigate( "MatchTaxonSearchScreen" ),
    // TODO(post MOB-2016 follow-up) do we actually need this, PhotosSection opens its own viewer
    openMediaViewer: notBuiltYet,
    addMedia: notBuiltYet,
    // TODO(MOB-2029)
    openDatePicker: notBuiltYet,
    setCaptive: notBuiltYet,
    // Asks NetInfo when it runs, so a retry held from an earlier render
    // doesn't act on that render's connection. Offline it only records that
    // (MOB-2043: refresh only once a connection is back)
    retry: async ( ) => {
      const { isConnected: connected } = await NetInfo.refresh( );
      const offline = connected === false;
      setOfflineAtLastLoad( offline );
      if ( offline ) return;
      refetchSuggestions( );
      refetchMatchV2Data( );
    },
  };

  // V2 draws its own top bar over the photos
  useLayoutEffect( ( ) => {
    navigation.setOptions( { headerShown: !matchV2Enabled } );
  }, [navigation, matchV2Enabled] );

  return (
    <>
      <BottomInsetViewWrapper>
        {matchV2Enabled
          ? matchV2State && matchV2Observation && (
            <MatchV2Provider
              state={matchV2State}
              data={matchV2Data}
              observation={matchV2Observation}
              actions={matchV2Actions}
            >
              <MatchV2Screen scrollRef={scrollRef} />
            </MatchV2Provider>
          )
          : (
            <Match
              observation={currentObservation}
              obsPhotos={obsPhotos}
              onSuggestionChosen={onSuggestionChosen}
              handleSaveOrDiscardPress={handleSaveOrDiscardPress}
              navToTaxonDetails={navToTaxonDetails}
              isFetchingLocation={isFetchingLocation}
              handleAddLocationPressed={handleAddLocationPressed}
              topSuggestion={topSuggestionWithLocalTaxon}
              otherSuggestions={suggestionsWithLocalTaxonPhotos}
              suggestionsLoading={suggestionsLoading}
              scrollRef={scrollRef}
              iconicTaxon={iconicTaxon}
              onIconicTaxonChosen={onIconicTaxonChosen}
              taxonToSave={explicitTaxon}
              onEditPhoto={photoEditingEnabled
                ? editPhotoInViewer
                : undefined}
              onMediaViewerClosed={identifyEditedPhoto}
            />
          )}
        {renderPermissionsGate( {
          // If the user grants location permission while on this screen,
          // we want to start watching the location no matter how the observation
          // was created (camera, sound recorder, etc.)
          onPermissionGranted: () => {
            setNeedLocation( true );
            getCurrentUserPlaceName( );
          },
          // If the user does not give location permissions in any form,
          // navigate to the location picker (if granted we just continue fetching the location)
          onModalHide: ( ) => {
            if ( !hasPermissions ) navToLocationPicker( );
          },
        } )}
      </BottomInsetViewWrapper>
      <PreMatchLoadingScreen isLoading={suggestionsLoading} />
    </>
  );
};

export default MatchContainer;
