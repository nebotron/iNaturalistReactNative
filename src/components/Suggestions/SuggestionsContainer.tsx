import {
  useNetInfo,
} from "@react-native-community/netinfo";
import { useNavigation, useRoute } from "@react-navigation/native";
import MediaViewerModal from "components/MediaViewer/MediaViewerModal";
import PhotoCropperModal from "components/MediaViewer/PhotoCropperModal";
import findIndex from "lodash/findIndex";
import sortBy from "lodash/sortBy";
import type { NoBottomTabStackScreenProps, TabStackScreenProps } from "navigation/types";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Alert } from "react-native";
import ObservationPhoto from "realmModels/ObservationPhoto";
import Photo from "realmModels/Photo";
import type { RealmPhoto } from "realmModels/types";
import { subscribeAnimalCropLog } from "sharedHelpers/animalCropLog";
import { isCaptive, usesLocationByDefault } from "sharedHelpers/captive";
import { log } from "sharedHelpers/logger";
import { cropSignature, onlineSuggestionsQueryKey } from "sharedHelpers/suggestionsQueryKey";
import {
  useCurrentUser,
  useLastScreen,
  useLocationPermission,
  useSuggestions,
} from "sharedHooks";
import useFeatureFlag from "sharedHooks/useFeatureFlag";
import useInputImageTracking from "sharedHooks/useInputImageTracking";
import type { TopSuggestionType } from "sharedHooks/useSuggestions/types";
import useTranslation from "sharedHooks/useTranslation";
import { FeatureFlag } from "stores/createFeatureFlagSlice";
import useStore from "stores/useStore";

import fetchCoarseUserLocation from "../../sharedHelpers/fetchCoarseUserLocation";
import flattenUploadParams from "./helpers/flattenUploadParams";
import useNavigateWithTaxonSelected from "./hooks/useNavigateWithTaxonSelected";
import usePreloadNextObservationSuggestions from "./hooks/usePreloadNextObservationSuggestions";
import useSelectGenus from "./hooks/useSelectGenus";
import SoundSuggestionsContainer, { soundUrisForObservation } from "./SoundSuggestionsContainer";
import Suggestions from "./Suggestions";
import TaxonSearchButton from "./TaxonSearchButton";

export enum FETCH_STATUSES {
  FETCH_STATUS_LOADING = "loading",
  FETCH_STATUS_ONLINE_FETCHED = "online-fetched",
  FETCH_STATUS_ONLINE_ERROR = "online-error",
  FETCH_STATUS_OFFLINE_FETCHED = "offline-fetched",
  FETCH_STATUS_OFFLINE_ERROR = "offline-error",
  FETCH_STATUS_OFFLINE_SKIPPED = "offline-skipped",
  FETCH_STATUS_ONLINE_SKIPPED = "online-skipped"
}

// Re-framing the photo has to produce a fresh request rather than replay the
// suggestions cached for the previous framing, so the framing is part of the
// key. Built in suggestionsQueryKey because the prefetch helper has to key
// its results identically or the screen won't find them.
const getQueryKey = onlineSuggestionsQueryKey;

interface Suggestion {
  combined_score: number;
  taxon: {
    id: number;
    name: string;
  };
}

interface Suggestions {
  otherSuggestions: Suggestion[];
  topSuggestion: Suggestion | null;
  topSuggestionType: TopSuggestionType;
}

const initialState = {
  onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
  offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
  scoreImageParams: null,
  mediaViewerVisible: false,
  observationUuid: undefined,
  queryKey: [],
  selectedPhotoUri: null,
  shouldUseEvidenceLocation: false,
};

// Image params are built asynchronously (resizing, subject detection), so by
// the time they're ready the user may have picked another photo or moved on to
// the next observation. Results built for a photo that's no longer selected are
// dropped rather than paired with whatever is on screen now.
const isStale = ( state, action ) => action.forPhotoUri !== undefined
  && action.forPhotoUri !== state.selectedPhotoUri;

const reducer = ( state, action ) => {
  switch ( action.type ) {
    case "SET_UPLOAD_PARAMS":
      if ( isStale( state, action ) ) return state;
      return {
        ...state,
        scoreImageParams: action.scoreImageParams,
        queryKey: getQueryKey( state.selectedPhotoUri, state.shouldUseEvidenceLocation ),
      };
    case "SELECT_PHOTO":
      if ( action.observationUuid !== state.observationUuid ) return state;
      return {
        ...state,
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
        offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
        selectedPhotoUri: action.selectedPhotoUri,
        scoreImageParams: action.scoreImageParams,
        queryKey: getQueryKey( action.selectedPhotoUri, state.shouldUseEvidenceLocation ),
      };
    // The selected photo was re-framed by hand, so the same photo is scored
    // again over the newly framed region. Only the online request uses the
    // crop, so the offline status (and the results already on screen) stay put
    // until the new suggestions arrive.
    case "RECROP_PHOTO":
      if ( isStale( state, action ) ) return state;
      return {
        ...state,
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
        scoreImageParams: action.scoreImageParams,
        queryKey: getQueryKey( state.selectedPhotoUri, state.shouldUseEvidenceLocation ),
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
    case "TOGGLE_LOCATION":
      if ( isStale( state, action ) ) return state;
      return {
        ...state,
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
        offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_LOADING,
        scoreImageParams: action.scoreImageParams,
        shouldUseEvidenceLocation: action.shouldUseEvidenceLocation,
        queryKey: getQueryKey( state.selectedPhotoUri, action.shouldUseEvidenceLocation ),
      };
    case "SWITCH_SUGGESTIONS_MODEL":
      return {
        ...state,
        onlineFetchStatus: action.useOfflineModel
          ? FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED
          : FETCH_STATUSES.FETCH_STATUS_LOADING,
      };
    case "TOGGLE_MEDIA_VIEWER":
      return {
        ...state,
        mediaViewerVisible: action.mediaViewerVisible,
      };
    case "RESET_OBSERVATION":
      return {
        ...initialState,
        observationUuid: action.observationUuid,
        selectedPhotoUri: action.selectedPhotoUri,
        scoreImageParams: action.scoreImageParams,
        shouldUseEvidenceLocation: action.shouldUseEvidenceLocation,
        queryKey: getQueryKey( action.selectedPhotoUri, action.shouldUseEvidenceLocation ),
      };
    default:
      throw new Error( );
  }
};

const { useRealm } = RealmContext;
const logger = log.extend( "SuggestionsContainer" );

const SuggestionsContainer = ( ) => {
  const realm = useRealm( );
  const { t } = useTranslation( );
  const navigation = useNavigation<
    NoBottomTabStackScreenProps<"Suggestions">["navigation"] &
    TabStackScreenProps<"Suggestions">["navigation"]
  >( );
  const { params } = useRoute<
    NoBottomTabStackScreenProps<"Suggestions">["route"] &
    TabStackScreenProps<"Suggestions">["route"]
  >( );
  const { isConnected } = useNetInfo( );
  const currentObservation = useStore( state => state.currentObservation );
  const currentUser = useCurrentUser( );

  // Observations created locally have no stored user, so they belong to the
  // current user. Only when a user is present and differs is this someone
  // else's observation (e.g. suggesting an ID from ObsDetails), in which case
  // we frame the photo with subject detection for the thumbnail and CV request.
  const belongsToCurrentUser = !currentObservation?.user?.login
    || currentObservation.user.login === currentUser?.login;
  const detectSubject = !belongsToCurrentUser;
  const innerPhotos = ObservationPhoto.mapInnerPhotos( currentObservation );
  // ObservationPhoto.mapObsPhotoUris returns *new* strings with every call,
  // so these values need to be stabilized
  const photoUris = useMemo(
    ( ) => ObservationPhoto.mapObsPhotoUris( currentObservation ),
    [currentObservation],
  );
  const soundUris = useMemo(
    ( ) => soundUrisForObservation( currentObservation ),
    [currentObservation],
  );
  // A sound picked from the thumbnail strip. This container stays mounted
  // while it's selected so the photo's suggestions are still there when the
  // user taps back to a photo. Kept per observation, so moving to another
  // observation starts over on its first photo.
  const [selectedSound, setSelectedSound] = useState<{
    observationUuid?: string;
    uri: string;
  } | null>( null );
  const selectedSoundUri = selectedSound?.observationUuid === currentObservation?.uuid
    ? selectedSound?.uri
    : undefined;
  const updateObservationKeys = useStore( state => state.updateObservationKeys );
  const replacePhotoInObservation = useStore( state => state.replacePhotoInObservation );
  const photoEditingEnabled = useFeatureFlag( FeatureFlag.PhotoEditingEnabled );
  const deletePhotoFromObservation = useStore( state => state.deletePhotoFromObservation );
  const { trackImageDeleted } = useInputImageTracking( );

  const observationPhotos = useMemo(
    ( ) => currentObservation?.observationPhotos || [],
    [currentObservation?.observationPhotos],
  );

  const evidenceHasLocation = !!currentObservation?.latitude;
  const useLocationByDefault = usesLocationByDefault( currentObservation );

  const [state, dispatch] = useReducer( reducer, {
    ...initialState,
    observationUuid: currentObservation?.uuid,
    selectedPhotoUri: photoUris[0],
    shouldUseEvidenceLocation: useLocationByDefault,
    // set up front so cached online suggestions can be read on first render
    queryKey: getQueryKey( photoUris[0], useLocationByDefault ),
  } );
  const [preferOfflineModel, setPreferOfflineModel] = useState( false );

  // Moving on to the next observation (bulk ID, multi-obs flow) swaps the
  // photos on screen at once, so the selected photo -- which the suggestions
  // are for -- has to switch in the same render. Waiting for the new photo's
  // image params first left the new photo showing the previous observation's
  // suggestions until they were ready. Params are filled in by the effect below.
  if (
    currentObservation?.uuid
    && state.observationUuid !== currentObservation.uuid
    && photoUris[0]
  ) {
    setPreferOfflineModel( false );
    dispatch( {
      type: "RESET_OBSERVATION",
      observationUuid: currentObservation.uuid,
      selectedPhotoUri: photoUris[0],
      scoreImageParams: null,
      shouldUseEvidenceLocation: useLocationByDefault,
    } );
  }

  usePreloadNextObservationSuggestions( );

  const {
    hasPermissions,
    renderPermissionsGate,
    requestPermissions,
  } = useLocationPermission( );
  const lastScreen = useLastScreen( );
  const showImproveWithLocationButton = useMemo( ( ) => hasPermissions === false
    && isConnected
    && lastScreen === "Camera", [
    hasPermissions,
    isConnected,
    lastScreen,
  ] );
  const improveWithLocationButtonOnPress = useCallback( ( ) => {
    requestPermissions( );
  }, [requestPermissions] );

  const {
    scoreImageParams,
    onlineFetchStatus,
    offlineFetchStatus,
    mediaViewerVisible,
    queryKey,
    selectedPhotoUri,
    shouldUseEvidenceLocation,
  } = state;

  const shouldFetchOnlineSuggestions = !preferOfflineModel
    && ( hasPermissions !== undefined )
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
      }
    },
    [],
  );

  const onFetched = useCallback(
    ( { isOnline }: { isOnline: boolean } ) => {
      if ( isOnline ) {
        dispatch( {
          type: "SET_ONLINE_FETCH_STATUS",
          onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_FETCHED,
        } );
      } else {
        dispatch( {
          type: "SET_OFFLINE_FETCH_STATUS",
          offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_OFFLINE_FETCHED,
        } );
      }
    },
    [],
  );

  const {
    suggestions,
    usingOfflineSuggestions,
    tryOfflineSuggestions,
  } = useSuggestions( selectedPhotoUri, {
    shouldFetchOnlineSuggestions,
    onFetchError,
    onFetched,
    scoreImageParams,
    queryKey,
    onlineSuggestionsAttempted,
    preferOfflineModel,
    pendingLocation: shouldUseEvidenceLocation
      ? { latitude: currentObservation?.latitude, longitude: currentObservation?.longitude }
      : undefined,
  } );

  const navigateWithTaxonSelected = useNavigateWithTaxonSelected( { vision: true } );
  const { genusEligibleTaxonIds, handleSelectGenus } = useSelectGenus(
    suggestions,
    navigateWithTaxonSelected,
  );

  const createUploadParams = useCallback( async ( uri: string, showLocation: boolean ) => {
    const newImageParams = await flattenUploadParams( uri, detectSubject );
    if ( showLocation && currentObservation?.latitude ) {
      newImageParams.lat = currentObservation?.latitude;
      newImageParams.lng = currentObservation?.longitude;
    }
    return newImageParams;
  }, [
    currentObservation,
    detectSubject,
  ] );

  const onPressPhoto = useCallback(
    async ( uri: string ) => {
      if ( uri === selectedPhotoUri ) {
        dispatch( {
          type: "TOGGLE_MEDIA_VIEWER",
          mediaViewerVisible: true,
        } );
      } else {
        const newImageParams = await createUploadParams( uri, shouldUseEvidenceLocation );
        dispatch( {
          type: "SELECT_PHOTO",
          observationUuid: state.observationUuid,
          selectedPhotoUri: uri,
          scoreImageParams: newImageParams,
        } );
        if ( preferOfflineModel ) {
          dispatch( {
            type: "SET_ONLINE_FETCH_STATUS",
            onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED,
          } );
        }
      }
    },
    [
      createUploadParams,
      selectedPhotoUri,
      shouldUseEvidenceLocation,
      preferOfflineModel,
      state.observationUuid,
    ],
  );

  // Framing the selected photo by hand — saving in the crop editor this screen
  // opens — is a request to identify that region, so the photo is scored
  // again with the new framing.
  const selectedCrop = useSyncExternalStore(
    subscribeAnimalCropLog,
    ( ) => cropSignature( selectedPhotoUri ),
  );
  const scoredFramingRef = useRef( { uri: selectedPhotoUri, crop: selectedCrop } );
  useEffect( ( ) => {
    const previous = scoredFramingRef.current;
    scoredFramingRef.current = { uri: selectedPhotoUri, crop: selectedCrop };
    // A different photo is already scored by whatever selected it.
    if ( previous.uri !== selectedPhotoUri ) return;
    if ( previous.crop === selectedCrop ) return;
    // Only the online request is built from the cropped image.
    if ( !selectedPhotoUri || preferOfflineModel ) return;
    createUploadParams( selectedPhotoUri, shouldUseEvidenceLocation ).then( params => {
      dispatch( {
        type: "RECROP_PHOTO",
        forPhotoUri: selectedPhotoUri,
        scoreImageParams: params,
      } );
    } );
  }, [
    createUploadParams,
    preferOfflineModel,
    selectedCrop,
    selectedPhotoUri,
    shouldUseEvidenceLocation,
  ] );

  // Editing the selected photo, here or in ObsEdit, gives it a new file and so
  // a new uri. Follow it, so the photo stays selected and its suggestions are
  // for the photo as it looks now.
  const selectedPhotoUuidRef = useRef<string | undefined>( undefined );
  useEffect( ( ) => {
    if ( state.observationUuid !== currentObservation?.uuid ) return;
    const selectedIdx = photoUris.indexOf( selectedPhotoUri );
    if ( selectedIdx > -1 ) {
      selectedPhotoUuidRef.current = observationPhotos[selectedIdx]?.uuid;
      return;
    }
    // Edits made in the media viewer wait until it closes
    if ( mediaViewerVisible || !selectedPhotoUuidRef.current ) return;
    const newUri = photoUris[observationPhotos.findIndex(
      obsPhoto => obsPhoto.uuid === selectedPhotoUuidRef.current,
    )];
    if ( !newUri ) return;
    dispatch( {
      type: "SELECT_PHOTO",
      observationUuid: state.observationUuid,
      selectedPhotoUri: newUri,
      scoreImageParams: null,
    } );
    if ( preferOfflineModel ) {
      dispatch( {
        type: "SET_ONLINE_FETCH_STATUS",
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED,
      } );
    }
    createUploadParams( newUri, shouldUseEvidenceLocation ).then( newImageParams => {
      dispatch( {
        type: "SET_UPLOAD_PARAMS",
        forPhotoUri: newUri,
        scoreImageParams: newImageParams,
      } );
    } );
  }, [
    createUploadParams,
    currentObservation?.uuid,
    mediaViewerVisible,
    observationPhotos,
    photoUris,
    preferOfflineModel,
    selectedPhotoUri,
    shouldUseEvidenceLocation,
    state.observationUuid,
  ] );

  // offline suggestions load first, so loading only depends on them unless
  // offline is unavailable (e.g. a remote photo with no connection) or failed
  // while online ones are still on their way. Without image params the online
  // request can't be made, as when the photo file can't be read at all.
  const waitingOnOnline = offlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_OFFLINE_ERROR
    && isConnected
    && !!scoreImageParams
    && !preferOfflineModel;
  const isLoading = usingOfflineSuggestions && ( tryOfflineSuggestions && !waitingOnOnline
    ? offlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_LOADING
    : onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_LOADING );

  const toggleLocation = useCallback( async ( { showLocation }: { showLocation: boolean } ) => {
    const newImageParams = await createUploadParams( selectedPhotoUri, showLocation );
    dispatch( {
      type: "TOGGLE_LOCATION",
      forPhotoUri: selectedPhotoUri,
      shouldUseEvidenceLocation: showLocation,
      scoreImageParams: newImageParams,
    } );
    if ( preferOfflineModel ) {
      dispatch( {
        type: "SET_ONLINE_FETCH_STATUS",
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED,
      } );
    }
  }, [
    createUploadParams,
    selectedPhotoUri,
    preferOfflineModel,
  ] );

  // The user can go on to ObsEdit, mark the organism captive or wild, and come
  // back to this screen, which goes back to that status's default
  const captive = isCaptive( currentObservation );
  const captiveRef = useRef( { uuid: currentObservation?.uuid, captive } );
  useEffect( ( ) => {
    const previous = captiveRef.current;
    captiveRef.current = { uuid: currentObservation?.uuid, captive };
    if ( previous.uuid !== currentObservation?.uuid || previous.captive === captive ) return;
    if ( useLocationByDefault === shouldUseEvidenceLocation ) return;
    toggleLocation( { showLocation: useLocationByDefault } );
  }, [
    captive,
    currentObservation?.uuid,
    shouldUseEvidenceLocation,
    toggleLocation,
    useLocationByDefault,
  ] );

  const toggleSuggestionsModel = useCallback( ( nextUseOfflineModel: boolean ) => {
    if ( nextUseOfflineModel === preferOfflineModel ) {
      return;
    }
    setPreferOfflineModel( nextUseOfflineModel );
    dispatch( {
      type: "SWITCH_SUGGESTIONS_MODEL",
      useOfflineModel: nextUseOfflineModel,
    } );
  }, [preferOfflineModel] );

  const hideLocationToggleButton = usingOfflineSuggestions
    || isLoading
    || showImproveWithLocationButton
    || !isConnected
    || !evidenceHasLocation;

  const setImageParams = useCallback( async ( ) => {
    if ( isConnected === false ) {
      // Skip online suggestions; try offline model for local photos
      dispatch( {
        type: "SET_ONLINE_FETCH_STATUS",
        onlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_ONLINE_SKIPPED,
      } );
      if ( selectedPhotoUri && !selectedPhotoUri.includes( "https://" ) ) {
        const newImageParams = await createUploadParams(
          selectedPhotoUri,
          shouldUseEvidenceLocation,
        );
        dispatch( {
          type: "SET_UPLOAD_PARAMS",
          forPhotoUri: selectedPhotoUri,
          scoreImageParams: newImageParams,
        } );
      } else {
        dispatch( {
          type: "SET_OFFLINE_FETCH_STATUS",
          offlineFetchStatus: FETCH_STATUSES.FETCH_STATUS_OFFLINE_SKIPPED,
        } );
      }
      return;
    }
    const newImageParams = await createUploadParams( selectedPhotoUri, shouldUseEvidenceLocation );
    dispatch( {
      type: "SET_UPLOAD_PARAMS",
      forPhotoUri: selectedPhotoUri,
      scoreImageParams: newImageParams,
    } );
  }, [
    createUploadParams,
    isConnected,
    selectedPhotoUri,
    shouldUseEvidenceLocation,
  ] );

  // The selected photo's file, if it's local and not uploaded yet
  const selectedLocalFilePath = innerPhotos.find( photo => !photo.url
    && Photo.getLocalPhotoUri( photo.localFilePath ) === selectedPhotoUri )?.localFilePath;
  const hasNoSuggestions = !suggestions?.topSuggestion
    && suggestions?.otherSuggestions?.length === 0;
  // Offer cropping only when the online model found nothing to suggest
  const canCropSelectedPhoto = photoEditingEnabled
    && !!selectedLocalFilePath
    && onlineFetchStatus === FETCH_STATUSES.FETCH_STATUS_ONLINE_FETCHED
    && !usingOfflineSuggestions
    && hasNoSuggestions;
  const [localFilePathToCrop, setLocalFilePathToCrop] = useState<string | null>( null );
  const closeCropper = useCallback( ( ) => setLocalFilePathToCrop( null ), [] );

  // Selecting a photo fetches new suggestions for it
  const selectPhoto = useCallback( async ( uri: string ) => {
    const newImageParams = await createUploadParams( uri, shouldUseEvidenceLocation );
    dispatch( {
      type: "SELECT_PHOTO",
      selectedPhotoUri: uri,
      scoreImageParams: newImageParams,
    } );
  }, [createUploadParams, dispatch, shouldUseEvidenceLocation] );

  // Swap the cropped copy into the observation, then select it
  const selectCroppedPhoto = useCallback( async ( uri: string, newLocalFilePath: string ) => {
    replacePhotoInObservation( uri, newLocalFilePath );
    const croppedUri = Photo.getLocalPhotoUri( newLocalFilePath );
    if ( croppedUri ) await selectPhoto( croppedUri );
  }, [replacePhotoInObservation, selectPhoto] );

  // The selected photo's URI after edits made in the media viewer. It's
  // selected when the viewer closes, so a run of edits fetches suggestions
  // once, and only if the selected photo was the one edited
  const [editedSelectedPhotoUri, setEditedSelectedPhotoUri] = useState<string | null>( null );
  const editPhotoInViewer = useCallback( ( uri: string, newLocalFilePath: string ) => {
    replacePhotoInObservation( uri, newLocalFilePath );
    if ( uri === ( editedSelectedPhotoUri || selectedPhotoUri ) ) {
      setEditedSelectedPhotoUri( Photo.getLocalPhotoUri( newLocalFilePath ) || null );
    }
  }, [editedSelectedPhotoUri, replacePhotoInObservation, selectedPhotoUri] );

  const closeMediaViewer = useCallback( ( ) => {
    dispatch( {
      type: "TOGGLE_MEDIA_VIEWER",
      mediaViewerVisible: false,
    } );
    if ( editedSelectedPhotoUri ) {
      setEditedSelectedPhotoUri( null );
      selectPhoto( editedSelectedPhotoUri );
    }
  }, [dispatch, editedSelectedPhotoUri, selectPhoto] );

  // Build image params for the observation the screen just moved on to (the
  // first one gets them from the focus listener below).
  const paramsObservationUuidRef = useRef( state.observationUuid );
  useEffect( ( ) => {
    if ( paramsObservationUuidRef.current === state.observationUuid ) return;
    paramsObservationUuidRef.current = state.observationUuid;
    setImageParams( );
  }, [setImageParams, state.observationUuid] );

  const headerRight = useCallback( ( ) => <TaxonSearchButton />, [] );

  // Only set image params when they haven't been set yet. Offline suggestions
  // can finish loading before the focus event fires, so we can't use suggestion
  // state as the signal — scoreImageParams being null is the true indicator.
  const shouldSetImageParams = scoreImageParams === null;

  useEffect( ( ) => {
    const unsubscribe = navigation.addListener( "focus", ( ) => {
      // resizeImage crashes if trying to resize an https:// photo while there is no internet
      // in this situation, we can skip creating upload parameters since we're loading
      // offline suggestions anyway
      if ( shouldSetImageParams ) {
        setImageParams();
      }
      navigation.setOptions( { headerRight } );
    } );
    return unsubscribe;
  }, [navigation, setImageParams, shouldSetImageParams, headerRight] );

  const onPermissionGranted = useCallback( async ( ) => {
    const userLocation = await fetchCoarseUserLocation( );
    updateObservationKeys( userLocation );
    const newImageParams = await flattenUploadParams( selectedPhotoUri, detectSubject );
    newImageParams.lat = userLocation?.latitude;
    newImageParams.lng = userLocation?.longitude;
    dispatch( {
      type: "TOGGLE_LOCATION",
      forPhotoUri: selectedPhotoUri,
      shouldUseEvidenceLocation: true,
      scoreImageParams: newImageParams,
    } );
  }, [detectSubject, selectedPhotoUri, updateObservationKeys] );

  const afterMediaDeleted = useCallback( ( ) => {
    const freshObservation = useStore.getState( ).currentObservation;
    const freshPhotoUris = ObservationPhoto.mapObsPhotoUris( freshObservation );
    if ( freshPhotoUris.length === 0 ) {
      dispatch( { type: "TOGGLE_MEDIA_VIEWER", mediaViewerVisible: false } );
      navigation.goBack( );
      return;
    }
    const newUri = freshPhotoUris[freshPhotoUris.length - 1];
    createUploadParams( newUri, shouldUseEvidenceLocation ).then( params => {
      dispatch( {
        type: "SELECT_PHOTO",
        observationUuid: state.observationUuid,
        selectedPhotoUri: newUri,
        scoreImageParams: params,
      } );
    } );
  }, [createUploadParams, navigation, shouldUseEvidenceLocation, state.observationUuid] );

  const onDeletePhoto = useCallback( async ( uriToDelete: string ) => {
    try {
      await ObservationPhoto.deletePhoto( uriToDelete, currentObservation, realm );
    } catch ( deletePhotoError ) {
      // Still on the server: keep it here too, so the observation matches.
      logger.error( "Failed to delete photo", deletePhotoError );
      Alert.alert(
        t( "Failed-to-delete-photo" ),
        t( "Please-try-again-when-you-are-connected-to-the-internet" ),
      );
      return;
    }
    deletePhotoFromObservation( uriToDelete );
    trackImageDeleted( uriToDelete );
    afterMediaDeleted( );
  }, [
    afterMediaDeleted,
    currentObservation,
    deletePhotoFromObservation,
    realm,
    t,
    trackImageDeleted,
  ] );

  // Adding an ID from ObsDetails doesn't save the observation, so there's
  // nothing to edit
  const isEditingObservation = belongsToCurrentUser
    && params?.entryScreen !== "ObsDetails"
    && params?.lastScreen !== "ObsDetails";

  // Cropping here only reframes what computer vision scores (re-scored by the
  // crop log effect above); the observation photo keeps its own crop. Its
  // brightness does change, if the user is editing the observation.
  const onCropPhotoUri = useCallback( ( uri: string ) => {
    const photoIdx = photoUris.indexOf( uri );
    if ( photoIdx === -1 ) { return; }
    dispatch( { type: "TOGGLE_MEDIA_VIEWER", mediaViewerVisible: false } );
    navigation.navigate( "ImageCropEditor", {
      imageUri: uri,
      context: "observationEdit",
      observationPhotoUuid: observationPhotos[photoIdx]?.uuid,
      cvOnly: true,
      applyBrightness: isEditingObservation,
      onCropSaved: ( newPhotoUri?: string ) => {
        if ( uri !== selectedPhotoUri ) { void onPressPhoto( newPhotoUri ?? uri ); }
      },
    } );
  }, [
    isEditingObservation,
    navigation,
    observationPhotos,
    onPressPhoto,
    photoUris,
    selectedPhotoUri,
  ] );

  const onCropPhoto = useCallback( ( photo: RealmPhoto ) => {
    const photoIdx = innerPhotos.findIndex( candidate => (
      Photo.displayLocalOrRemoteLargePhoto( candidate as RealmPhoto )
        === Photo.displayLocalOrRemoteLargePhoto( photo )
    ) );
    if ( photoUris[photoIdx] ) { onCropPhotoUri( photoUris[photoIdx] ); }
  }, [innerPhotos, onCropPhotoUri, photoUris] );

  const onPressSound = useCallback( ( uri: string ) => {
    setSelectedSound( { observationUuid: currentObservation?.uuid, uri } );
  }, [currentObservation?.uuid] );

  // From a sound, tapping the photo that was last selected just shows its
  // suggestions again instead of opening the media viewer.
  const onPressPhotoFromSound = useCallback( ( uri: string ) => {
    setSelectedSound( null );
    if ( uri !== selectedPhotoUri ) { void onPressPhoto( uri ); }
  }, [onPressPhoto, selectedPhotoUri] );

  const handleReorderPhotos = useCallback( ( { data: newPhotoUris }: { data: string[] } ) => {
    const newObsPhotos = observationPhotos.map( obsPhoto => {
      const photoUri = Photo.displayLocalOrRemoteMediumPhoto( obsPhoto.photo );
      const newPosition = findIndex( newPhotoUris, p => p === photoUri );
      return { ...obsPhoto, position: newPosition };
    } );
    const sortedObsPhotos = sortBy( newObsPhotos, obsPhoto => obsPhoto.position );
    updateObservationKeys( { observationPhotos: sortedObsPhotos } );
  }, [observationPhotos, updateObservationKeys] );

  if ( selectedSoundUri && soundUris.includes( selectedSoundUri ) ) {
    return (
      <SoundSuggestionsContainer
        detectSubject={detectSubject}
        onPressPhoto={onPressPhotoFromSound}
        onPressSound={onPressSound}
        photoUris={photoUris}
        soundUri={selectedSoundUri}
      />
    );
  }

  return (
    <>
      <Suggestions
        detectSubject={detectSubject}
        genusEligibleTaxonIds={genusEligibleTaxonIds}
        handleSkip={( ) => navigateWithTaxonSelected( undefined )}
        hideLocationToggleButton={hideLocationToggleButton}
        hideSkip={params?.hideSkip}
        improveWithLocationButtonOnPress={improveWithLocationButtonOnPress}
        isLoading={isLoading}
        observationUuid={state.observationUuid}
        shouldUseEvidenceLocation={shouldUseEvidenceLocation}
        onCropSelectedPhoto={canCropSelectedPhoto
          ? ( ) => setLocalFilePathToCrop( selectedLocalFilePath )
          : undefined}
        onCropPhoto={onCropPhotoUri}
        onPressPhoto={onPressPhoto}
        onPressSound={onPressSound}
        onReorderPhotos={handleReorderPhotos}
        onSelectGenus={handleSelectGenus}
        onTaxonChosen={navigateWithTaxonSelected}
        photoUris={photoUris}
        selectedPhotoUri={selectedPhotoUri}
        showImproveWithLocationButton={!!showImproveWithLocationButton}
        soundUris={soundUris}
        suggestions={suggestions}
        toggleLocation={toggleLocation}
        toggleSuggestionsModel={toggleSuggestionsModel}
        useOfflineModel={usingOfflineSuggestions}
      />
      <MediaViewerModal
        autoDetectSubject={detectSubject}
        editable={lastScreen === "ObsEdit" || lastScreen === "Camera"}
        showModal={mediaViewerVisible}
        onClose={closeMediaViewer}
        onEditPhoto={photoEditingEnabled
          ? editPhotoInViewer
          : undefined}
        onDeletePhoto={onDeletePhoto}
        onCropPhoto={onCropPhoto}
        onReorderPhotos={handleReorderPhotos}
        initialIndex={photoUris.indexOf( selectedPhotoUri )}
        uri={selectedPhotoUri}
        photos={innerPhotos}
      />
      <PhotoCropperModal
        localFilePath={localFilePathToCrop}
        onClose={closeCropper}
        onEditPhoto={selectCroppedPhoto}
      />
      {renderPermissionsGate( { onPermissionGranted } )}
    </>
  );
};

// Observations with sounds but no photos get suggestions from Audio ID
const SuggestionsScreen = ( ) => {
  const currentObservation = useStore( state => state.currentObservation );
  return ObservationPhoto.mapObsPhotoUris( currentObservation ).length === 0
    && soundUrisForObservation( currentObservation ).length > 0
    ? <SoundSuggestionsContainer />
    : <SuggestionsContainer />;
};

export default SuggestionsScreen;
