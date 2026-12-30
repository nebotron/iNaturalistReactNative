import { Realm } from "@realm/react";
import type { ApiSuggestion } from "api/types";
import type { VideoClip } from "components/PhotoImporter/helpers/videoImportHelpers";
import cloneDeep from "lodash/cloneDeep";
import isEmpty from "lodash/isEmpty";
import isEqual from "lodash/isEqual";
import pull from "lodash/pull";
import remove from "lodash/remove";
import { GEOPRIVACY_OPEN } from "realmModels/geoprivacy";
import ObservationPhoto from "realmModels/ObservationPhoto";
import Photo from "realmModels/Photo";
import Sound from "realmModels/Sound";
import type { RealmObservation, RealmObservationPojo } from "realmModels/types";
import {
  resolveDevicePhotoUriForRemovedObservationPhoto,
} from "sharedHelpers/deleteDevicePhotosDuringObservationPrep";
import type { DevicePhotoLocation } from "sharedHelpers/devicePhotoLocation";
import {
  normalizeDevicePhotoUri,
  registerImportedPhotoDeviceUriMappings,
} from "sharedHelpers/getOriginalDevicePhotoUri";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import type { BackupMapping } from "sharedHelpers/rollbackPhotos";
import type { StateCreator } from "zustand";

interface RollbackSnapshot {
  observations: RealmObservationPojo[];
  currentObservationIndex: number;
  cameraUris: string[];
  cameraRollUris: string[];
  photoLibraryUris: string[];
  originalDevicePhotoUris: string[];
  importedPhotoDeviceUriByLocalUri: Record<string, string>;
  removedOriginalDevicePhotoUris: string[];
  evidenceToAdd: string[];
  newPhotoUris: string[];
  unsavedChanges: boolean;
}

export interface GroupedPhoto {
  // Absent on a sound-only item, e.g. the audio track of an imported video
  photos?: {
    image: {
        uri: string;
        // The uri the photo had before it was first cropped, which it's
        // still known by on screen (see groupedPhotoKey)
        key?: string;
        // Set once the photo has been cropped
        crop?: NormalizedCrop;
        // Where the Photos app says it was taken
        deviceLocation?: DevicePhotoLocation;
    };
    timestamp?: number;
    // Set while the photo is still being copied out of the device library: the
    // cell drawn for it is a placeholder standing in for a file the import has
    // not written yet.
    pending?: boolean;
    // False for media the crop editor will never open -- a video, or a GIF.
    // See GroupedMediaPhotoItem in photoLibraryMediaHelpers.
    croppable?: boolean;
    // On a GIF made from a video: the video, and the part of it the GIF shows
    // (absent until the user changes it). See VideoGifEditor.
    videoUri?: string;
    videoClip?: VideoClip;
  }[];
  soundUri?: string;
  // What a sound-only item is sorted by, since it has no photo to read a
  // timestamp from
  timestamp?: number;
}

// What a placeholder turns into once its media has landed: the photos that
// take its place (none, if the copy failed), anything else that came out of
// the same asset, and the device-photo bookkeeping that was waiting on the
// copied file's uri.
export interface GroupedPhotoResolution {
  photos?: GroupedPhoto["photos"];
  // Only ever the sound a video yielded alongside its GIF
  extraItems?: { soundUri: string; timestamp?: number }[];
  originalDevicePhotoUris?: string[];
  deviceUriMappings?: { localUri: string; deviceUri: string | null | undefined }[];
}

// Placeholders only resolve in the process that started their copy, so
// persisting them would restore an import that can never finish (see
// useResumeGroupPhotos).
// Runs on every store write (persist's partialize), so while an import is
// copying photos a fresh copy of every group came back each time: the persist
// layer saw a changed list and re-serialized the whole of Group Photos to disk
// on writes that had nothing to do with it (upload progress, scroll offsets).
// The same input now returns the same output, and a group with nothing
// pending is kept as is.
let lastPendingInput: GroupedPhoto[] | null = null;
let lastPendingOutput: GroupedPhoto[] = [];
export const dropPendingGroupPhotos = ( groups: GroupedPhoto[] ): GroupedPhoto[] => {
  if ( groups === lastPendingInput ) return lastPendingOutput;
  let output = groups;
  if ( groups?.some( group => group.photos?.some( photo => photo.pending ) ) ) {
    output = groups
      .map( group => ( group.photos?.some( photo => photo.pending )
        ? { ...group, photos: group.photos.filter( photo => !photo.pending ) }
        : group ) )
      .filter( group => ( group.photos?.length ?? 0 ) > 0 || group.soundUri );
  }
  lastPendingInput = groups;
  lastPendingOutput = output;
  return output;
};

// Swaps the pending photo with placeholderUri for the media it was standing in
// for, leaving everything else where it is. With no resolution photos the
// placeholder just goes, and so does its group if that leaves it empty.
// Returns the groups unchanged if no group holds the placeholder.
export const resolvePlaceholderInGroups = (
  groups: GroupedPhoto[],
  placeholderUri: string,
  resolution: GroupedPhotoResolution | null,
): GroupedPhoto[] => {
  const index = groups.findIndex(
    group => group.photos?.some(
      photo => photo.pending && photo.image?.uri === placeholderUri,
    ),
  );
  if ( index < 0 ) { return groups; }
  const group = groups[index];
  const photos = ( group.photos || [] ).flatMap( photo => (
    photo.pending && photo.image?.uri === placeholderUri
      ? resolution?.photos || []
      : [photo] ) );
  const resolved = [...groups];
  // A copy that failed, or a video that yielded neither a GIF nor audio,
  // leaves nothing behind and its cell goes away.
  const keepGroup = photos.length > 0 || !!group.soundUri;
  if ( keepGroup ) {
    resolved[index] = { ...group, photos };
  } else {
    resolved.splice( index, 1 );
  }
  // Inserted next to the item they came from rather than re-sorted, so
  // nothing already on screen moves under the user mid-import.
  if ( resolution?.extraItems?.length ) {
    resolved.splice(
      keepGroup
        ? index + 1
        : index,
      0,
      ...resolution.extraItems,
    );
  }
  return resolved;
};

// What one Group Photos edit (remove, combine, separate, duplicate) changed,
// so the undo button can put it back.
interface GroupPhotosUndoEntry {
  // The grid as it was just before the edit
  groups: GroupedPhoto[];
  // Photos (by groupedPhotoKey) and sounds (by soundUri) the edit removed:
  // the only things missing from the grid now that undoing may bring back.
  // Anything else missing went some other way (the cropper's delete) and
  // stays gone.
  removedKeys?: string[];
  // Device URIs the removal newly recorded as removed, and newly staged for
  // deletion, to be taken back out when it's undone
  removedDeviceUris?: string[];
  pendingDeletionUris?: string[];
}

// Undo is for the last few edits, not the whole session
const MAX_GROUP_PHOTOS_UNDO = 50;

interface LastLocationPickerState {
  region: {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
  };
  accuracy: number;
  locationName: string;
}

export interface GroupCropResume {
  imageUri?: string;
  pendingImageUris: string[];
  cropImport: boolean;
  skipUris: string[];
  // The unsaved crop the user had framed on imageUri
  crop?: NormalizedCrop;
}

interface CameraStateOptions {
  evidenceToAdd?: string[];
  cameraUris?: string[];
}

interface PhotoImporterOptions {
  photoLibraryUris?: string[];
  savingPhoto?: boolean;
  evidenceToAdd?: string[];
  groupedPhotos?: GroupedPhoto[];
  observations?: RealmObservationPojo[];
  firstObservationDefaults?: Partial<RealmObservationPojo>;
}

interface ObservationFlowState {
  aICameraSuggestion: ApiSuggestion | null;
  cameraRollUris: string[];
  currentObservation: RealmObservationPojo | null;
  currentObservationIndex: number;
  evidenceToAdd: string[];
  photoLibraryUris: string[];
  originalDevicePhotoUris: string[];
  importedPhotoDeviceUriByLocalUri: Record<string, string>;
  removedOriginalDevicePhotoUris: string[];
  pendingGroupPhotoDeletionUris: string[];
  groupedPhotos: GroupedPhoto[];
  // Not persisted: undo lasts as long as the Group Photos screen does
  groupPhotosUndoStack: GroupPhotosUndoEntry[];
  // Where the Group Photos cropper was left with photos still to crop, so
  // opening it again picks up there
  groupCropResume: GroupCropResume | null;
  observations: RealmObservationPojo[];
  observationMarkedAsViewedAt: Date | null;
  cameraUris: string[];
  savingPhoto: boolean;
  savedOrUploadedMultiObsFlow: boolean;
  bulkUploadMode: boolean;
  unsavedChanges: boolean;
  totalSavedObservations: number;
  sentinelFileName: string | null;
  newPhotoUris: string[];
  rollbackSnapshot: RollbackSnapshot | null;
  backupMappings: BackupMapping[];
  firstObservationDefaults?: Partial<RealmObservationPojo>;
  lastLocationPickerState: LastLocationPickerState | null;
}

interface ObservationFlowActions {
  deletePhotoFromObservation: ( uri: string ) => void;
  deleteSoundFromObservation: ( uri: string ) => void;
  replacePhotoInObservation: ( uri: string, newLocalFilePath: string ) => void;
  resetObservationFlowSlice: ( ) => void;
  setGroupCropResume: ( resume: GroupCropResume | null ) => void;
  addCameraRollUris: ( uris: string[] ) => void;
  addOriginalDevicePhotoUris: ( uris: string[] ) => void;
  addImportedPhotoDeviceUriMappings: (
    mappings: { localUri: string; deviceUri: string | null | undefined }[],
  ) => void;
  attachDeviceUrisToObservationPhotos: (
    mappings: { localUri: string; deviceUri: string | null | undefined }[],
  ) => void;
  setSavingPhoto: ( saving: boolean ) => void;
  setCameraState: ( options: CameraStateOptions ) => void;
  setCurrentObservationIndex: ( index: number ) => void;
  removeObservationFromMultiObsFlowAtIndex: ( removedIndex: number ) => void;
  setGroupedPhotos: ( photos: GroupedPhoto[] ) => void;
  resolveGroupedPhotoPlaceholder: (
    placeholderUri: string,
    resolution: GroupedPhotoResolution | null,
  ) => boolean;
  setObservationMarkedAsViewedAt: ( date: Date | null ) => void;
  setObservations: ( updatedObservations: RealmObservationPojo[] ) => void;
  setPhotoImporterState: ( options: PhotoImporterOptions ) => void;
  setSavedOrUploadedMultiObsFlow: ( ) => void;
  setBulkUploadMode: ( enabled: boolean ) => void;
  appendBulkIdObservations: ( newObservations: RealmObservationPojo[] ) => void;
  updateObservations: ( updatedObservations: RealmObservationPojo[] ) => void;
  updateObservationKeys: (
    keysAndValues: Partial<RealmObservationPojo>,
    setUnsavedChanges?: boolean,
  ) => void;
  getCurrentObservation: ( ) => RealmObservationPojo | null;
  prepareObsEdit: ( observation: RealmObservationPojo ) => void;
  prepareCamera: ( ) => void;
  incrementTotalSavedObservations: ( ) => void;
  setSentinelFileName: ( sentinelFileName: string | null ) => void;
  setNewPhotoUris: ( newPhotoUris: string[] ) => void;
  setAICameraSuggestion: ( suggestion: ApiSuggestion | null ) => void;
  restoreRollbackSnapshot: ( ) => void;
  setBackupMappings: ( mappings: BackupMapping[] ) => void;
  clearRollbackSnapshot: ( ) => void;
  setRollbackSnapshot: ( ) => void;
  setLastLocationPickerState: ( state: LastLocationPickerState | null ) => void;
  addPendingGroupPhotoDeletionUris: ( uris: string[] ) => void;
  removePendingGroupPhotoDeletionUris: ( uris: string[] ) => void;
  pushGroupPhotosUndo: ( entry: GroupPhotosUndoEntry ) => void;
  popGroupPhotosUndo: ( ) => GroupPhotosUndoEntry | undefined;
  clearGroupPhotosUndo: ( ) => void;
}

export type ObservationFlowSlice = ObservationFlowState & ObservationFlowActions;

const DEFAULT_STATE: ObservationFlowState = {
  aICameraSuggestion: null,
  cameraRollUris: [],
  currentObservation: null,
  currentObservationIndex: 0,
  evidenceToAdd: [],
  photoLibraryUris: [],
  originalDevicePhotoUris: [],
  importedPhotoDeviceUriByLocalUri: {},
  removedOriginalDevicePhotoUris: [],
  pendingGroupPhotoDeletionUris: [],
  groupedPhotos: [],
  groupPhotosUndoStack: [],
  groupCropResume: null,
  observations: [],
  // Track when any obs was last marked as viewed so we know when to update
  // the notifications indicator
  observationMarkedAsViewedAt: null,
  // Array of URIs of photos taken in the camera. These should be fully
  // processed, including rotation or any other transformations. It might
  // also include URIs of other photos that need to be visible as previews in
  // the camera
  cameraUris: [],
  savingPhoto: false,
  savedOrUploadedMultiObsFlow: false,
  bulkUploadMode: false,
  unsavedChanges: false,
  totalSavedObservations: 0,
  sentinelFileName: null,
  newPhotoUris: [],
  rollbackSnapshot: null,
  backupMappings: [],
  lastLocationPickerState: null,
};

const removeObsSoundFromObservation = (
  currentObservation: RealmObservationPojo | null,
  uri: string,
): RealmObservationPojo[] => {
  if ( isEmpty( currentObservation ) ) { return []; }
  const updatedObservation = currentObservation;
  const obsSounds = Array.from( currentObservation?.observationSounds || [] );
  if ( obsSounds.length > 0 ) {
    remove(
      obsSounds,
      obsSound => (
        obsSound.sound.file_url === uri
        || Sound.getLocalSoundUri( obsSound.sound.file_url ) === uri
      ),
    );
    updatedObservation.observationSounds = obsSounds;
    return [updatedObservation];
  }
  return [currentObservation];
};

const observationToJSON = (
  observation: RealmObservationPojo | RealmObservation | null,
): RealmObservationPojo | null => ( observation instanceof Realm.Object
  ? observation.toJSON( ) as unknown as RealmObservationPojo
  : observation );

/** Keeps index in range when the observations array is replaced with a shorter list */
const clampObservationIndex = ( index: number, length: number ): number => {
  if ( length <= 0 ) { return 0; }
  return Math.min( Math.max( index, 0 ), length - 1 );
};

const keysAndValuesToJSON = (
  keysAndValues: Partial<RealmObservationPojo>,
): Partial<RealmObservationPojo> => {
  const result: Record<string, unknown> = {};
  Object.keys( keysAndValues ).forEach( key => {
    const value = keysAndValues[key as keyof RealmObservationPojo];
    result[key] = value instanceof Realm.Object
      ? value.toJSON( )
      : value;
  } );
  return result as Partial<RealmObservationPojo>;
};

const observationPhotoMatchesUri = (
  obsPhoto: RealmObservationPojo["observationPhotos"][number],
  uri: string,
): boolean => ObservationPhoto.matchesUri( obsPhoto, uri );

// What the user sees for a key, so that values displayed the same way compare as
// equal: no geoprivacy shows as open, and obscured coordinates show as the
// private ones.
const displayedValue = (
  observation: Partial<RealmObservationPojo> | null,
  key: keyof RealmObservationPojo,
): unknown => {
  switch ( key ) {
    case "geoprivacy":
      return observation?.geoprivacy || GEOPRIVACY_OPEN;
    case "latitude":
      return observation?.privateLatitude || observation?.latitude;
    case "longitude":
      return observation?.privateLongitude || observation?.longitude;
    // The same taxon can come from Realm or the API with different fields
    case "taxon":
      return observation?.taxon?.id;
    default:
      return observation?.[key];
  }
};

// Whether these values differ from the observation's, as opposed to the user
// confirming what was already there
const changesObservation = (
  keysAndValues: Partial<RealmObservationPojo>,
  observation: RealmObservationPojo | null,
): boolean => ( Object.keys( keysAndValues ) as ( keyof RealmObservationPojo )[] )
  .some( key => {
    const before = displayedValue( observation, key );
    const after = displayedValue( keysAndValues, key );
    // Unset, blank, zero and false all look the same in the form
    if ( !before && !after ) return false;
    return !isEqual( before, after );
  } );

const updateObservationKeysWithState = (
  keysAndValues: Partial<RealmObservationPojo>,
  state: ObservationFlowState,
) => {
  const {
    observations,
    currentObservation,
    currentObservationIndex,
  } = state;
  const updatedObservations = observations;
  const updatedObservation = {
    ...observationToJSON( currentObservation ),
    ...keysAndValues,
  } as RealmObservationPojo;
  updatedObservations[currentObservationIndex] = updatedObservation;
  return updatedObservations;
};

const createObservationFlowSlice: StateCreator<ObservationFlowSlice> = ( set, get ) => ( {
  ...DEFAULT_STATE,
  deletePhotoFromObservation: ( uri: string ) => {
    let deviceUriToDelete: string | null = null;

    set( currentState => {
      const newObservations = [...currentState.observations];
      let newObservation: RealmObservationPojo | null = null;
      if ( newObservations.length > 0 ) {
        newObservation = newObservations[currentState.currentObservationIndex];
        const index = newObservation.observationPhotos.findIndex(
          op => observationPhotoMatchesUri( op, uri ),
        );
        if ( index > -1 ) {
          const removedPhoto = newObservation.observationPhotos[index];
          deviceUriToDelete = normalizeDevicePhotoUri(
            resolveDevicePhotoUriForRemovedObservationPhoto(
              removedPhoto,
              newObservation.observationPhotos,
              index,
              currentState.cameraRollUris,
              currentState.importedPhotoDeviceUriByLocalUri,
            ),
          );
          newObservation = {
            ...newObservation,
            observationPhotos: [
              ...newObservation.observationPhotos.slice( 0, index ),
              ...newObservation.observationPhotos.slice( index + 1 ),
            ],
          };
          newObservations[currentState.currentObservationIndex] = newObservation;
        }
      }

      let { cameraRollUris } = currentState;
      let { importedPhotoDeviceUriByLocalUri } = currentState;
      if ( deviceUriToDelete ) {
        const cameraRollIndex = cameraRollUris.findIndex(
          rollUri => normalizeDevicePhotoUri( rollUri ) === deviceUriToDelete,
        );
        if ( cameraRollIndex > -1 ) {
          cameraRollUris = [
            ...cameraRollUris.slice( 0, cameraRollIndex ),
            ...cameraRollUris.slice( cameraRollIndex + 1 ),
          ];
        }

        importedPhotoDeviceUriByLocalUri = Object.fromEntries(
          Object.entries( currentState.importedPhotoDeviceUriByLocalUri )
            .filter( ( [_, mappedUri] ) => (
              normalizeDevicePhotoUri( mappedUri ) !== deviceUriToDelete
            ) ),
        );
      }

      return {
        cameraUris: [...pull( currentState.cameraUris, uri )],
        cameraRollUris,
        evidenceToAdd: [...pull( currentState.evidenceToAdd, uri )],
        observations: newObservations,
        currentObservation: newObservation
          ? observationToJSON( newObservation )
          : null,
        importedPhotoDeviceUriByLocalUri,
        originalDevicePhotoUris: deviceUriToDelete
          ? currentState.originalDevicePhotoUris.filter(
            originalUri => normalizeDevicePhotoUri( originalUri ) !== deviceUriToDelete,
          )
          : currentState.originalDevicePhotoUris,
        removedOriginalDevicePhotoUris: deviceUriToDelete
          ? [...new Set( [
            ...currentState.removedOriginalDevicePhotoUris,
            deviceUriToDelete,
          ] )]
          : currentState.removedOriginalDevicePhotoUris,
        unsavedChanges: true,
      };
    } );
  },
  // Points a local photo at an edited copy of its file. The observation photo
  // keeps its uuid and position, so saving updates it in place
  replacePhotoInObservation: ( uri: string, newLocalFilePath: string ) => set( state => {
    const observation = state.observations[state.currentObservationIndex];
    if ( !observation ) return {};
    const newObservation = {
      ...observation,
      observationPhotos: observation.observationPhotos.map( observationPhoto => (
        Photo.getLocalPhotoUri( observationPhoto.photo?.localFilePath ) === uri
          ? {
            ...observationPhoto,
            photo: {
              ...observationPhoto.photo,
              localFilePath: newLocalFilePath,
              // So the uploader sends the edited file even if the old one was sent
              _updated_at: new Date( ),
            },
          }
          : observationPhoto
      ) ),
    };
    const newObservations = [...state.observations];
    newObservations[state.currentObservationIndex] = newObservation;
    return {
      observations: newObservations,
      currentObservation: newObservation,
      unsavedChanges: true,
    };
  } ),
  deleteSoundFromObservation: ( uri: string ) => set( state => {
    const newObservations = removeObsSoundFromObservation(
      state.observations[state.currentObservationIndex],
      uri,
    );
    const newObservation = newObservations[state.currentObservationIndex];
    return {
      observations: newObservations,
      currentObservation: newObservation,
      unsavedChanges: true,
    };
  } ),
  resetObservationFlowSlice: ( ) => set( state => ( {
    ...DEFAULT_STATE,
    lastLocationPickerState: state.lastLocationPickerState,
  } ) ),
  setLastLocationPickerState: ( lastLocationPickerState: LastLocationPickerState | null ) => set( {
    lastLocationPickerState,
  } ),
  // One store update for a whole removal, rather than one per photo
  addPendingGroupPhotoDeletionUris: ( uris: string[] ) => set( state => ( {
    pendingGroupPhotoDeletionUris: [
      ...new Set( [...state.pendingGroupPhotoDeletionUris, ...uris] ),
    ],
  } ) ),
  removePendingGroupPhotoDeletionUris: ( uris: string[] ) => set( state => {
    const restored = new Set( uris );
    return {
      pendingGroupPhotoDeletionUris: state.pendingGroupPhotoDeletionUris
        .filter( uri => !restored.has( uri ) ),
    };
  } ),
  pushGroupPhotosUndo: ( entry: GroupPhotosUndoEntry ) => set( state => ( {
    groupPhotosUndoStack: [...state.groupPhotosUndoStack, entry].slice( -MAX_GROUP_PHOTOS_UNDO ),
  } ) ),
  popGroupPhotosUndo: ( ) => {
    const stack = get( ).groupPhotosUndoStack;
    const entry = stack[stack.length - 1];
    if ( entry ) set( { groupPhotosUndoStack: stack.slice( 0, -1 ) } );
    return entry;
  },
  clearGroupPhotosUndo: ( ) => set( state => ( state.groupPhotosUndoStack.length > 0
    ? { groupPhotosUndoStack: [] }
    : state ) ),
  addCameraRollUris: ( uris: string[] ) => set( state => {
    // A copy, because the array may be DEFAULT_STATE's
    const savedUris = [...state.cameraRollUris];
    // A placeholder uri means we don't know the real URI, probably b/c we
    // only had write permission so we were able to write the photo to the
    // camera roll but not read anything about it. Keep in mind this is just
    // a hack around a bug in CameraRoll. See
    // patches/@react-native-camera-roll+camera-roll+7.5.2.patch
    uris.forEach( uri => {
      if ( uri && !uri.match( /placeholder/ ) ) savedUris.push( uri );
    } );

    return ( {
      cameraRollUris: savedUris,
    } );
  } ),
  addOriginalDevicePhotoUris: ( uris: string[] ) => set( state => {
    const originalDevicePhotoUris = [...state.originalDevicePhotoUris];
    uris.forEach( uri => {
      if ( uri && !originalDevicePhotoUris.includes( uri ) ) {
        originalDevicePhotoUris.push( uri );
      }
    } );

    return { originalDevicePhotoUris };
  } ),
  addImportedPhotoDeviceUriMappings: (
    mappings: { localUri: string; deviceUri: string | null | undefined }[],
  ) => set( state => {
    const importedPhotoDeviceUriByLocalUri = {
      ...state.importedPhotoDeviceUriByLocalUri,
    };
    mappings.forEach( ( { localUri, deviceUri } ) => {
      registerImportedPhotoDeviceUriMappings(
        importedPhotoDeviceUriByLocalUri,
        localUri,
        deviceUri,
      );
    } );
    return { importedPhotoDeviceUriByLocalUri };
  } ),
  // Persists each device library ph:// URI onto its observation photo (matched
  // by local URI) so later features like device photo cleanup can find the
  // original device photo. Camera-captured photos are created before we know
  // their device library URI, so without this their originalDevicePhotoUri
  // stays null and they never match.
  attachDeviceUrisToObservationPhotos: mappings => set( state => {
    const validMappings = mappings
      .map( ( { localUri, deviceUri } ) => ( {
        localUri,
        deviceUri: normalizeDevicePhotoUri( deviceUri ),
      } ) )
      .filter(
        ( m ): m is { localUri: string; deviceUri: string } => !!( m.localUri && m.deviceUri ),
      );
    if ( validMappings.length === 0 ) {
      return {};
    }

    // Also record the local -> device URI mapping so other consumers (e.g.
    // tracked-location updates) can resolve device photos by local URI.
    const importedPhotoDeviceUriByLocalUri = {
      ...state.importedPhotoDeviceUriByLocalUri,
    };
    validMappings.forEach( ( { localUri, deviceUri } ) => {
      registerImportedPhotoDeviceUriMappings(
        importedPhotoDeviceUriByLocalUri,
        localUri,
        deviceUri,
      );
    } );

    const observations = state.observations.map( observation => {
      const obsPhotos = observation?.observationPhotos;
      if ( !obsPhotos || obsPhotos.length === 0 ) {
        return observation;
      }
      obsPhotos.forEach( obsPhoto => {
        if ( obsPhoto.originalDevicePhotoUri ) {
          return;
        }
        const match = validMappings.find(
          m => observationPhotoMatchesUri( obsPhoto, m.localUri ),
        );
        if ( match ) {
          obsPhoto.originalDevicePhotoUri = match.deviceUri;
        }
      } );
      return observation;
    } );

    return {
      importedPhotoDeviceUriByLocalUri,
      observations,
      currentObservation: observations.length > 0
        ? observations[state.currentObservationIndex]
        : state.currentObservation,
    };
  } ),
  setSavingPhoto: ( saving: boolean ) => set( { savingPhoto: saving } ),
  setCameraState: ( options: CameraStateOptions ) => set( state => ( {
    evidenceToAdd: options?.evidenceToAdd || state.evidenceToAdd,
    cameraUris:
      options?.cameraUris || state.cameraUris,
  } ) ),
  setCurrentObservationIndex: ( index: number ) => set( state => {
    const currentObservationIndex = clampObservationIndex(
      index,
      state.observations.length,
    );
    return {
      currentObservationIndex,
      currentObservation: state.observations.length > 0
        ? observationToJSON( state.observations[currentObservationIndex] )
        : null,
    };
  } ),
  removeObservationFromMultiObsFlowAtIndex: ( removedIndex: number ) => set( state => {
    if ( removedIndex < 0 || removedIndex >= state.observations.length ) {
      return {};
    }
    const observations = state.observations.filter(
      ( _obs, index ) => index !== removedIndex,
    );
    const wasLast = removedIndex === state.observations.length - 1;
    let { currentObservationIndex } = state;

    if ( removedIndex < currentObservationIndex ) {
      currentObservationIndex -= 1;
    } else if ( removedIndex === currentObservationIndex ) {
      currentObservationIndex = wasLast
        ? removedIndex - 1
        : removedIndex;
    }
    currentObservationIndex = clampObservationIndex(
      currentObservationIndex,
      observations.length,
    );

    return {
      observations,
      currentObservationIndex,
      currentObservation: observations.length > 0
        ? observationToJSON( observations[currentObservationIndex] )
        : null,
    };
  } ),
  setGroupCropResume: ( resume: GroupCropResume | null ) => set( { groupCropResume: resume } ),
  setGroupedPhotos: ( photos: GroupedPhoto[] ) => set( {
    groupedPhotos: photos,
  } ),
  // Swaps one placeholder cell for the media it was standing in for, leaving
  // the rest of the grid exactly where it is: the Group Photos screen is shown
  // before any photo has been copied, and each cell fills in as its own copy
  // lands. Returns false if the placeholder is gone (the import was discarded,
  // or the user removed the cell), which is the signal to stop doing work for
  // that photo.
  resolveGroupedPhotoPlaceholder: (
    placeholderUri: string,
    resolution: GroupedPhotoResolution | null,
  ): boolean => {
    // The grids the undo button can go back to are kept in step, so undoing
    // past the moment a photo landed doesn't bring back a placeholder that
    // nothing will ever fill in.
    const undoStack = get( ).groupPhotosUndoStack;
    const found = get( ).groupedPhotos.some(
      group => group.photos?.some(
        photo => photo.pending && photo.image?.uri === placeholderUri,
      ),
    );
    if ( !found ) {
      // Removed while it was copying: it goes from undo too, since nothing
      // would be left to fill it in.
      if ( undoStack.length > 0 ) {
        set( {
          groupPhotosUndoStack: undoStack.map( entry => ( {
            ...entry,
            groups: resolvePlaceholderInGroups( entry.groups, placeholderUri, null ),
          } ) ),
        } );
      }
      return false;
    }
    set( state => {
      const groupedPhotos = resolvePlaceholderInGroups(
        state.groupedPhotos,
        placeholderUri,
        resolution,
      );
      const importedPhotoDeviceUriByLocalUri = {
        ...state.importedPhotoDeviceUriByLocalUri,
      };
      ( resolution?.deviceUriMappings || [] ).forEach( ( { localUri, deviceUri } ) => {
        registerImportedPhotoDeviceUriMappings(
          importedPhotoDeviceUriByLocalUri,
          localUri,
          deviceUri,
        );
      } );
      const originalDevicePhotoUris = [...state.originalDevicePhotoUris];
      ( resolution?.originalDevicePhotoUris || [] ).forEach( uri => {
        if ( uri && !originalDevicePhotoUris.includes( uri ) ) {
          originalDevicePhotoUris.push( uri );
        }
      } );
      return {
        groupedPhotos,
        groupPhotosUndoStack: state.groupPhotosUndoStack.map( entry => ( {
          ...entry,
          groups: resolvePlaceholderInGroups( entry.groups, placeholderUri, resolution ),
        } ) ),
        photoLibraryUris: [
          ...state.photoLibraryUris,
          ...( resolution?.photos || [] ).map( photo => photo.image?.uri ).filter( Boolean ),
        ],
        importedPhotoDeviceUriByLocalUri,
        originalDevicePhotoUris,
      };
    } );
    return true;
  },
  setObservationMarkedAsViewedAt: ( date: Date | null ) => set( {
    observationMarkedAsViewedAt: date,
  } ),
  setObservations: (
    updatedObservations: RealmObservationPojo[],
  ) => set( state => {
    const observations = updatedObservations
      .map( observationToJSON )
      .filter( Boolean ) as RealmObservationPojo[];
    const currentObservationIndex = clampObservationIndex(
      state.currentObservationIndex,
      observations.length,
    );
    return {
      observations,
      currentObservationIndex,
      currentObservation: observations.length > 0
        ? observationToJSON( observations[currentObservationIndex] )
        : null,
    };
  } ),
  setPhotoImporterState: ( options: PhotoImporterOptions ) => set( state => ( {
    photoLibraryUris: options?.photoLibraryUris || state.photoLibraryUris,
    savingPhoto: options?.savingPhoto || state.savingPhoto,
    evidenceToAdd: options?.evidenceToAdd || state.evidenceToAdd,
    groupedPhotos: options?.groupedPhotos || state.groupedPhotos,
    // A new set of grouped photos is a new import, with nothing to undo
    groupPhotosUndoStack: options?.groupedPhotos
      ? []
      : state.groupPhotosUndoStack,
    observations: options?.observations || state.observations,
    currentObservation: observationToJSON(
      options?.observations?.[state.currentObservationIndex]
      || state.observations?.[state.currentObservationIndex],
    ),
    firstObservationDefaults: options?.firstObservationDefaults,
  } ) ),
  setSavedOrUploadedMultiObsFlow: ( ) => set( {
    savedOrUploadedMultiObsFlow: true,
  } ),
  setBulkUploadMode: ( enabled: boolean ) => set( {
    bulkUploadMode: enabled,
  } ),
  // Observations saved by an import still running in the background join a
  // bulk ID flow that's already open, at the end of its queue.
  appendBulkIdObservations: newObservations => set( state => {
    if ( !state.bulkUploadMode ) return {};
    const uuids = new Set( state.observations.map( obs => obs.uuid ) );
    const additions = newObservations
      .map( observationToJSON )
      .filter( ( obs ): obs is RealmObservationPojo => !!obs && !uuids.has( obs.uuid ) );
    if ( additions.length === 0 ) return {};
    return { observations: [...state.observations, ...additions] };
  } ),
  updateObservations: (
    updatedObservations: RealmObservationPojo[],
  ) => set( state => {
    const observations = updatedObservations
      .map( observationToJSON )
      .filter( Boolean ) as RealmObservationPojo[];
    const currentObservationIndex = clampObservationIndex(
      state.currentObservationIndex,
      observations.length,
    );
    return {
      observations,
      currentObservationIndex,
      currentObservation: observations.length > 0
        ? observationToJSON( observations[currentObservationIndex] )
        : null,
    };
  } ),
  // Worked out once: each pass converts the values (a Realm taxon, in bulk ID)
  // and the current observation to plain objects. Pass false for
  // setUnsavedChanges when the app, not the user, is making the update; changes
  // the user has already made still count as unsaved.
  updateObservationKeys: ( keysAndValues, setUnsavedChanges = true ) => set( state => {
    const newValues = keysAndValuesToJSON( keysAndValues );
    const unsavedChanges = state.unsavedChanges || (
      setUnsavedChanges
      && changesObservation( newValues, observationToJSON( state.currentObservation ) )
    );
    const observations = updateObservationKeysWithState( newValues, state );
    return {
      observations,
      currentObservation: observations[state.currentObservationIndex],
      unsavedChanges,
    };
  } ),
  // For situations where a consumer needs access to this part of state
  // immediately, not after a couple render cycles
  getCurrentObservation: ( ) => get( ).currentObservation,
  // Prepare state for showing ObsEdit for a single observation
  prepareObsEdit: ( observation: RealmObservationPojo ) => {
    get( ).resetObservationFlowSlice( );
    get( ).updateObservations( [observation] );
  },
  prepareCamera: () => {
    const existingPhotoUris = get( )
      .currentObservation
      ?.observationPhotos
      ?.map( op => op.photo.url || Photo.getLocalPhotoUri( op.photo.localFilePath ) )
      .filter( ( uri ): uri is string => uri != null ) || [];
    return set( { evidenceToAdd: [], cameraUris: existingPhotoUris } );
  },
  incrementTotalSavedObservations: ( ) => set( state => {
    const {
      totalSavedObservations: existingTotalSavedObservations,
    } = state;

    return ( {
      totalSavedObservations: existingTotalSavedObservations + 1,
    } );
  } ),
  setSentinelFileName: ( sentinelFileName: string | null ) => set( {
    sentinelFileName,
  } ),
  setNewPhotoUris: ( newPhotoUris: string[] ) => set( {
    newPhotoUris,
  } ),
  setAICameraSuggestion: ( suggestion: ApiSuggestion | null ) => set( {
    aICameraSuggestion: suggestion,
  } ),
  restoreRollbackSnapshot: ( ) => set( state => {
    const snapshot = state.rollbackSnapshot;
    if ( !snapshot ) return {};
    return {
      observations: snapshot.observations,
      currentObservation: snapshot.observations[snapshot.currentObservationIndex],
      currentObservationIndex: snapshot.currentObservationIndex,
      cameraUris: snapshot.cameraUris,
      cameraRollUris: snapshot.cameraRollUris,
      photoLibraryUris: snapshot.photoLibraryUris,
      originalDevicePhotoUris: snapshot.originalDevicePhotoUris,
      importedPhotoDeviceUriByLocalUri: snapshot.importedPhotoDeviceUriByLocalUri,
      removedOriginalDevicePhotoUris: snapshot.removedOriginalDevicePhotoUris,
      evidenceToAdd: snapshot.evidenceToAdd,
      newPhotoUris: snapshot.newPhotoUris,
      unsavedChanges: snapshot.unsavedChanges,
      rollbackSnapshot: null,
      backupMappings: [],
    };
  } ),
  setBackupMappings: ( mappings: BackupMapping[] ) => set( { backupMappings: mappings } ),
  clearRollbackSnapshot: ( ) => set( { rollbackSnapshot: null, backupMappings: [] } ),
  setRollbackSnapshot: ( ) => set( state => ( {
    rollbackSnapshot: {
      observations: cloneDeep( state.observations ),
      currentObservationIndex: state.currentObservationIndex,
      cameraUris: [...state.cameraUris],
      cameraRollUris: [...state.cameraRollUris],
      photoLibraryUris: [...state.photoLibraryUris],
      originalDevicePhotoUris: [...state.originalDevicePhotoUris],
      importedPhotoDeviceUriByLocalUri: {
        ...state.importedPhotoDeviceUriByLocalUri,
      },
      removedOriginalDevicePhotoUris: [...state.removedOriginalDevicePhotoUris],
      evidenceToAdd: [...state.evidenceToAdd],
      newPhotoUris: [...state.newPhotoUris],
      unsavedChanges: state.unsavedChanges,
    },
  } ) ),
} );

export const selectCanRollbackToMatch = ( state: ObservationFlowSlice ): boolean => (
  state.rollbackSnapshot !== null
  && state.rollbackSnapshot.observations[state.rollbackSnapshot.currentObservationIndex]?.uuid
    === state.currentObservation?.uuid
);

// Whether something the app fills in by itself, like the place name, counts as an
// unsaved change. It does for an observation that has never been saved, which
// would be lost by leaving, but not for one the user can go back to as it was.
export const selectAutomaticUpdatesAreUnsaved = ( state: ObservationFlowSlice ): boolean => (
  !state.currentObservation?._created_at && !selectCanRollbackToMatch( state )
);

export default createObservationFlowSlice;
