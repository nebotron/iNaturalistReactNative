import { useNavigation } from "@react-navigation/native";
import deleteRemoteObservationSound from "api/observationSounds";
import classnames from "classnames";
import MediaViewerModal from "components/MediaViewer/MediaViewerModal";
import { ActivityIndicator, INatIcon, INatIconButton } from "components/SharedComponents";
import CachedImage from "components/SharedComponents/CachedImage";
import {
  DraggableFlatList, Pressable, View,
} from "components/styledComponents";
import findIndex from "lodash/findIndex";
import sortBy from "lodash/sortBy";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback, useEffect, useMemo, useState,
} from "react";
import { Alert } from "react-native";
import type { DragEndParams, RenderItem } from "react-native-draggable-flatlist";
import { ScaleDecorator } from "react-native-draggable-flatlist";
import ObservationPhoto from "realmModels/ObservationPhoto";
import ObservationSound from "realmModels/ObservationSound";
import Photo from "realmModels/Photo";
import { log } from "sharedHelpers/logger";
import {
  discardPreparedObservationPhotos,
  prepareObservationPhotoForCrop,
} from "sharedHelpers/observationPhotoCropPreload";
import { useAuthenticatedMutation } from "sharedHooks";
import useFeatureFlag from "sharedHooks/useFeatureFlag";
import useInputImageTracking from "sharedHooks/useInputImageTracking";
import useTranslation from "sharedHooks/useTranslation";
import { FeatureFlag } from "stores/createFeatureFlagSlice";
import useStore from "stores/useStore";
import colors from "styles/tailwindColors";

const { useRealm } = RealmContext;
const logger = log.extend( "EvidenceList" );

interface SoundItem {
  file_url: string;
  hidden: boolean;
}

interface Props {
  handleAddEvidence?: ( ) => void;
  observationSounds?: {
    id?: number;
    sound: SoundItem;
    uuid: string;
  }[];
}

const EvidenceList = ( {
  handleAddEvidence,
  observationSounds = [],
}: Props ) => {
  const navigation = useNavigation( );
  const currentObservation = useStore( state => state.currentObservation );

  const deletePhotoFromObservation = useStore( state => state.deletePhotoFromObservation );
  const deleteSoundFromObservation = useStore( state => state.deleteSoundFromObservation );
  const replacePhotoInObservation = useStore( state => state.replacePhotoInObservation );
  const photoEditingEnabled = useFeatureFlag( FeatureFlag.PhotoEditingEnabled );
  const updateObservationKeys = useStore( state => state.updateObservationKeys );
  const savingPhoto = useStore( state => state.savingPhoto );
  const realm = useRealm( );
  const { t } = useTranslation( );
  const { trackImageDeleted } = useInputImageTracking( );
  const [selectedMediaUri, setSelectedMediaUri] = useState<string | null>( null );
  const [deleting, setDeleting] = useState( false );
  const imageClass = "h-16 w-16 justify-center mx-1.5 rounded-lg";

  const observationPhotos = useMemo(
    ( ) => currentObservation?.observationPhotos || [],
    [currentObservation?.observationPhotos],
  );

  const photoUris = useMemo(
    ( ) => observationPhotos
      .map( obsPhoto => Photo.displayLocalOrRemoteSquarePhoto( obsPhoto.photo ) )
      .filter( Boolean ),
    [observationPhotos],
  );

  const mediaUris = useMemo( ( ) => ( [
    ...photoUris,
    ...observationSounds.map( obsSound => obsSound.sound.file_url ),
  ] ), [photoUris, observationSounds] );

  const handleDragAndDrop = useCallback( ( { data: newPhotoPositions }: DragEndParams<string> ) => {
    const newObsPhotos = observationPhotos.map( ( obsPhoto => {
      const { photo } = obsPhoto;
      const photoUri = Photo.displayLocalOrRemoteSquarePhoto( photo );
      const newPosition = findIndex( newPhotoPositions, p => p === photoUri );
      obsPhoto.position = newPosition;
      return obsPhoto;
    } ) );
    const sortedObsPhotos = sortBy( newObsPhotos, obsPhoto => obsPhoto.position );
    updateObservationKeys( {
      observationPhotos: sortedObsPhotos,
    } );
  }, [
    observationPhotos,
    updateObservationKeys,
  ] );

  const openPhoto = useCallback( ( obsPhotoUri: string ) => {
    setSelectedMediaUri( obsPhotoUri );
    const obsPhoto = observationPhotos.find(
      candidate => Photo.displayLocalOrRemoteSquarePhoto( candidate.photo ) === obsPhotoUri,
    );
    if ( obsPhoto ) prepareObservationPhotoForCrop( obsPhoto );
  }, [observationPhotos] );

  const closeMediaViewer = useCallback( ( ) => {
    setSelectedMediaUri( null );
    discardPreparedObservationPhotos( );
  }, [] );

  useEffect( ( ) => ( ) => discardPreparedObservationPhotos( ), [] );

  const renderPhoto: RenderItem<string> = useCallback(
    ( { item: obsPhotoUri, drag } ) => (
      <ScaleDecorator>
        <Pressable
          onLongPress={drag}
          accessibilityRole="button"
          accessibilityLabel={t( "Select-or-drag-media" )}
          onPress={( ) => openPhoto( obsPhotoUri )}
          className={classnames( imageClass )}
          testID={`EvidenceList.${obsPhotoUri}`}
        >
          <CachedImage
            source={{ uri: obsPhotoUri }}
            testID="ObsEdit.photo"
            className="w-full h-full rounded-lg"
          />
        </Pressable>
      </ScaleDecorator>
    ),
    [openPhoto, t],
  );

  const renderFooter = useMemo( ( ) => (
    <View className="flex-1 flex-row">
      <View className="flex-row">
        { observationSounds.map( obsSound => (
          <View
            key={`sound-${obsSound.uuid}`}
            className={classnames( imageClass, "border-2" )}
          >
            <INatIconButton
              icon="sound-outline"
              onPress={( ) => setSelectedMediaUri( obsSound.sound.file_url )}
              accessibilityLabel="Sound"
              width={60}
              height={60}
              size={26}
            />
          </View>
        ) ) }
      </View>
      { savingPhoto && (
        <View className={classnames( imageClass )} testID="EvidenceList.saving">
          <View className="border-2 rounded-lg overflow-hidden w-fit h-full justify-center">
            <ActivityIndicator size={26} />
          </View>
        </View>
      ) }
    </View>
  ), [
    observationSounds,
    savingPhoto,
    setSelectedMediaUri,
  ] );

  const renderHeader = useMemo( ( ) => (
    <Pressable
      accessibilityLabel={t( "Add-evidence" )}
      accessibilityRole="button"
      onPress={handleAddEvidence}
      className={
        `${imageClass} border border-[2px] border-darkGray items-center justify-center ml-6`
      }
      testID="EvidenceList.add"
    >
      <INatIcon name="plus-bold" size={27} color={colors.darkGray} />
    </Pressable>
  ), [handleAddEvidence, t] );

  const afterMediaDeleted = useCallback( ( deletedUri: string ) => {
    // If there was was only one item and it was deleted, close the modal by
    // nullifying the selected media URI. Otherwise, choose the last
    // remaining item.
    //
    // A synced photo with a local file copy is identified by its local file
    // URI (what the delete button passes), but mediaUris stores the remote URL
    // for such photos. Normalize to the display URI before filtering.
    const matchedObsPhoto = observationPhotos.find( op => {
      const localUri = Photo.getLocalPhotoUri( op.photo?.localFilePath );
      return localUri === deletedUri || op.photo?.url === deletedUri;
    } );
    const effectiveDeletedUri = matchedObsPhoto
      ? Photo.displayLocalOrRemoteSquarePhoto( matchedObsPhoto.photo )
      : deletedUri;
    const remainingMediaUris = mediaUris.filter( uri => uri !== effectiveDeletedUri );
    if ( remainingMediaUris.length === 0 ) {
      closeMediaViewer( );
    } else {
      setSelectedMediaUri( remainingMediaUris[remainingMediaUris.length - 1] );
    }
    setDeleting( false );
  }, [closeMediaViewer, mediaUris, observationPhotos, setSelectedMediaUri] );

  const { mutate: deleteObservationSoundMutate } = useAuthenticatedMutation(
    ( params, optsWithAuth ) => deleteRemoteObservationSound( params, optsWithAuth ),
  );

  const onDeletePhoto = useCallback( async ( uriToDelete: string ) => {
    try {
      await ObservationPhoto.deletePhoto( uriToDelete, currentObservation, realm );
    } catch ( deletePhotoError ) {
      // Still on the server: keep it here too, so the observation matches.
      logger.error( "[EvidenceList] failed to delete photo: ", deletePhotoError );
      Alert.alert(
        t( "Failed-to-delete-photo" ),
        t( "Please-try-again-when-you-are-connected-to-the-internet" ),
      );
      return;
    }
    deletePhotoFromObservation( uriToDelete );
    trackImageDeleted( uriToDelete );
    afterMediaDeleted( uriToDelete );
  }, [
    afterMediaDeleted,
    currentObservation,
    deletePhotoFromObservation,
    realm,
    t,
    trackImageDeleted,
  ] );

  const onCropPhoto = useCallback( photo => {
    const cropUri = Photo.displayCropSourcePhoto( photo );
    if ( !cropUri ) {
      return;
    }

    const obsPhoto = observationPhotos.find( candidate => {
      const candidateUri = Photo.displayCropSourcePhoto( candidate.photo );
      const candidateLargeUri = Photo.displayLocalOrRemoteLargePhoto( candidate.photo );
      const candidateSquareUri = Photo.displayLocalOrRemoteSquarePhoto( candidate.photo );
      return candidateUri === cropUri
        || candidateLargeUri === Photo.displayLocalOrRemoteLargePhoto( photo )
        || candidateSquareUri === Photo.displayLocalOrRemoteSquarePhoto( photo );
    } );

    if ( !obsPhoto ) {
      return;
    }

    setSelectedMediaUri( null );
    discardPreparedObservationPhotos( cropUri );
    navigation.navigate( "ImageCropEditor", {
      imageUri: cropUri,
      context: "observationEdit",
      observationPhotoUuid: obsPhoto.uuid,
      onCropSaved: () => setSelectedMediaUri( null ),
    } );
  }, [navigation, observationPhotos, setSelectedMediaUri] );

  const onDeleteSound = useCallback( async ( uriToDelete: string ) => {
    const obsSound = observationSounds.find( os => os.sound.file_url === uriToDelete );
    async function removeLocalSound( ) {
      deleteSoundFromObservation( uriToDelete );
      await ObservationSound.deleteLocalObservationSound(
        realm,
        uriToDelete,
        currentObservation.uuid,
      );
      afterMediaDeleted( uriToDelete );
    }
    setDeleting( true );
    // If sound was synced, delete the remote copy immediately and then remove
    // the local
    if ( obsSound?.id ) {
      deleteObservationSoundMutate( { uuid: obsSound.uuid }, {
        onSuccess: removeLocalSound,
        onError: deleteRemoteObservationSoundError => {
          setDeleting( false );
          logger.error(
            "[EvidenceList.js] failed to delete remote observation sound: ",
            deleteRemoteObservationSoundError,
          );
          Alert.alert(
            t( "Failed-to-delete-sound" ),
            t( "Please-try-again-when-you-are-connected-to-the-internet" ),
          );
        },
      } );
    } else {
      // If sound was not synced, just remove it locally
      await removeLocalSound( );
    }
  }, [
    afterMediaDeleted,
    currentObservation?.uuid,
    deleteObservationSoundMutate,
    deleteSoundFromObservation,
    realm,
    observationSounds,
    t,
  ] );

  const evidenceList = useMemo( ( ) => (
    <DraggableFlatList
      testID="EvidenceList.DraggableFlatList"
      horizontal
      data={photoUris}
      renderItem={renderPhoto}
      keyExtractor={obsPhoto => obsPhoto}
      onDragEnd={handleDragAndDrop}
      ListHeaderComponent={renderHeader}
      ListFooterComponent={renderFooter}
      className="py-5"
    />
  ), [
    handleDragAndDrop,
    photoUris,
    renderFooter,
    renderHeader,
    renderPhoto,
  ] );

  return (
    <>
      {evidenceList}
      <MediaViewerModal
        editable
        deleting={deleting}
        onClose={closeMediaViewer}
        onCropPhoto={onCropPhoto}
        onDeletePhoto={onDeletePhoto}
        onDeleteSound={onDeleteSound}
        onEditPhoto={photoEditingEnabled
          ? replacePhotoInObservation
          : undefined}
        onReorderPhotos={handleDragAndDrop}
        photos={observationPhotos.map( obsPhoto => obsPhoto.photo )}
        showModal={!!selectedMediaUri || deleting}
        sounds={observationSounds.map( obsSound => obsSound.sound )}
        soundObservation={currentObservation}
        uri={selectedMediaUri}
      />
    </>
  );
};

export default EvidenceList;
