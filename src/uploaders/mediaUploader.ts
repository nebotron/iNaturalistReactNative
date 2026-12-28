import { exists, stat } from "@dr.pogodin/react-native-fs";
import { createOrUpdateEvidence } from "api/observations";
import inatjs from "inaturalistjs";
import type Realm from "realm";
import ObservationPhoto from "realmModels/ObservationPhoto";
import Photo from "realmModels/Photo";
import Sound from "realmModels/Sound";
import type {
  RealmObservation,
  RealmObservationPhoto,
  RealmObservationSound,
  RealmPhoto,
  RealmSound,
} from "realmModels/types";
import { log } from "sharedHelpers/logger";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import prepareMediaForUpload from "uploaders/dataTransformation/prepareMediaForUpload";
import { trackEvidenceUpload } from "uploaders/utils/progressTracker";
import markRecordUploaded from "uploaders/utils/realmSync";
import withRetry from "uploaders/utils/retry";
import { beginUploadStats, noteMediaUploaded } from "uploaders/utils/uploadStats";

const logger = log.extend( "mediaUploader" );

export type EvidenceType = "Photo" | "ObservationPhoto" | "Sound" | "ObservationSound";
export type ActionType = "upload" | "attach" | "update";

interface UploadOptions {
  api_token?: string;
  signal: AbortSignal;
}

interface MediaApiResponse {
  page: number;
  per_page: number;
  total_results: number;
  results: {
    id: number;
    // Photos only: the uploaded photo's square URL.
    url?: string;
  }[];
}

interface MappedObservationPhotoForUpdating {
  id: string;
  observation_photo: {
    observation_id: number;
    position: number;
  };
}

interface MappedObservationPhotoForAttaching {
  observation_photo: {
    uuid: string;
    observation_id: number;
    photo_id: number;
    position: number;
  };
}

interface MappedPhotoForUploading {
  file: {
    uri: string;
    name: string;
    type: string;
  };
}

interface MappedSoundForUploading {
  uuid: string;
  file: {
    uri: string;
    name: string;
    type: string;
  };
}

interface MappedObservationSoundForAttaching {
  "observation_sound[observation_id]": number;
  "observation_sound[sound_id]": number;
  "observation_sound[uuid]": string;
}

interface ApiEndpoint {
  (
    params: MappedObservationPhotoForUpdating
      | MappedObservationPhotoForAttaching
      | MappedPhotoForUploading
      | MappedSoundForUploading
      | MappedObservationSoundForAttaching,
    options: UploadOptions
  ): Promise<MediaApiResponse>;
}

// Marks for media already attached, held so the caller can save them together
// with the observation's own mark in one Realm commit. An attach that finishes
// after they were taken (another one failed) saves its mark itself.
export const createDeferredMarks = ( ) => {
  let marks: ( ( ) => void )[] | null = [];
  return {
    add: ( mark: ( ) => void ) => {
      if ( marks ) marks.push( mark );
      else mark( );
    },
    take: ( ) => {
      const taken = marks ?? [];
      marks = null;
      return taken;
    },
  };
};
type DeferredMarks = ReturnType<typeof createDeferredMarks>;

export type Evidence = RealmObservationPhoto | RealmObservationSound | RealmPhoto | RealmSound;

interface MediaItems {
  unsyncedObservationPhotos: RealmObservationPhoto[];
  modifiedObservationPhotos: RealmObservationPhoto[];
  modifiedPhotosNeedingReupload: RealmPhoto[];
  unsyncedObservationSounds: RealmObservationSound[];
}

// The size of the file about to be sent, for the slow-upload line; 0 when it
// can't be read
const uploadFileBytes = async ( uri: string | null | undefined ): Promise<number> => {
  if ( !uri ) return 0;
  try {
    return Number( ( await stat( stripFilePrefix( uri ) ) ).size ) || 0;
  } catch {
    return 0;
  }
};

const uploadSingleEvidence = async (
  evidence: Evidence,
  type: EvidenceType,
  action: ActionType,
  observationId: number | null | undefined,
  apiEndpoint: ApiEndpoint,
  options: UploadOptions,
  observationUUID: string,
  realm: Realm,
  deferredMarks?: DeferredMarks,
): Promise<MediaApiResponse | null> => {
  // Make sure the photo's on-disk upload file isn't too large for the API,
  // re-resizing (and persisting the smaller file) when it is. Without this,
  // photos left oversized by an older code path 413 on every attempt.
  if ( type === "Photo" && action === "upload" ) {
    const photo = evidence as RealmPhoto;
    const uploadableUri = await Photo.ensureUploadableLocalFile( photo.localFilePath );
    if ( uploadableUri && uploadableUri !== Photo.getLocalPhotoUri( photo.localFilePath ) ) {
      realm.write( () => {
        photo.localFilePath = uploadableUri;
      } );
    }
  }

  const params = prepareMediaForUpload(
    evidence,
    type,
    action,
    observationId,
  );
  const evidenceUUID = evidence.uuid;
  // Captured while the record is definitely still valid: an embedded
  // Photo/Sound can be invalidated while its upload is in flight, and after
  // that even reading this field throws. It's how we find the live record
  // again when marking it uploaded.
  let localFilePath: string | null | undefined;
  if ( type === "Photo" ) {
    ( { localFilePath } = evidence as RealmPhoto );
  } else if ( type === "Sound" ) {
    localFilePath = ( evidence as RealmSound ).file_url;
  }

  // Determine if this is an upload or an attachment operation
  // for progress tracking
  const isAttachOperation = observationId != null;
  const evidenceProgress = trackEvidenceUpload( observationUUID );

  const uploadBytes = action === "upload"
    ? await uploadFileBytes( type === "Photo"
      ? Photo.getLocalPhotoUri( localFilePath ?? undefined )
      : Sound.getLocalSoundUri( localFilePath ?? undefined ) )
    : 0;
  const sendStartedAt = Date.now( );
  const response = await withRetry( () => createOrUpdateEvidence(
    apiEndpoint,
    params,
    options,
  ) );
  if ( action === "upload" ) {
    noteMediaUploaded( observationUUID, uploadBytes, Date.now( ) - sendStartedAt );
  }

  if ( !response ) {
    throw new Error( `Failed to upload ${type} ${evidenceUUID}: no response from server` );
  }

  if ( type === "Photo" && action === "upload" ) {
    // Before marking the photo uploaded: that switches every screen to the
    // remote URL, which should already be in the cache by then.
    await Photo.seedImageCache( response.results?.[0]?.url, localFilePath );
  }

  if ( response && observationUUID ) {
    // TODO: can't mark records as uploaded by primary key for ObsPhotos and ObsSound anymore
    const mark = ( ) => markRecordUploaded( observationUUID, evidenceUUID, type, response, realm, {
      record: evidence,
      localFilePath,
    } );
    if ( deferredMarks ) deferredMarks.add( mark );
    else mark( );
    if ( isAttachOperation ) {
      // This is attaching evidence to an observation
      evidenceProgress.attached( );
    } else {
      // This is uploading evidence
      evidenceProgress.uploaded( );
    }
  }

  return response;
};

interface Operation {
  evidence: Evidence;
  type: EvidenceType;
  action: ActionType;
  observationId: number | null | undefined;
  apiEndpoint: ApiEndpoint;
}

async function processMediaOperations(
  operations: Operation[],
  options: UploadOptions,
  observationUUID: string,
  realm: Realm,
  deferredMarks?: DeferredMarks,
): Promise<MediaApiResponse[]> {
  // use a single Promise.all instead of nested Promise.alls like we were doing before
  return Promise.all(
    operations.map( operation => uploadSingleEvidence(
      operation.evidence,
      operation.type,
      operation.action,
      operation.observationId,
      operation.apiEndpoint,
      options,
      observationUUID,
      realm,
      deferredMarks,
    ) ),
  );
}

// How long after uploading a photo or sound its server copy can still be
// attached. Older ones are sent again, in case the server has since discarded a
// file that was never attached to anything.
const REUSE_UPLOADED_MEDIA_MS = 24 * 60 * 60 * 1000;

// Whether an earlier attempt already got this file to the server, so it only
// needs attaching. Otherwise an observation interrupted partway starts over on
// every retry, and one with many photos may never finish on a slow connection.
const isAlreadyUploaded = ( media?: RealmPhoto | RealmSound | null ): boolean => {
  if ( media?.id == null || !media._synced_at ) return false;
  if ( media._updated_at && media._synced_at <= media._updated_at ) return false;
  return Date.now( ) - media._synced_at.getTime( ) < REUSE_UPLOADED_MEDIA_MS;
};

const filterMediaForUpload = ( observation: RealmObservation ): {
  unsyncedPhotos: RealmPhoto[];
  unsyncedSounds: RealmSound[];
  unsyncedObservationPhotos: RealmObservationPhoto[];
  modifiedObservationPhotos: RealmObservationPhoto[];
  modifiedPhotosNeedingReupload: RealmPhoto[];
  unsyncedObservationSounds: RealmObservationSound[];
  alreadyUploadedCount: number;
} => {
  const hasPhotos = observation?.observationPhotos?.length > 0;

  // get photos that haven't been synced yet
  const unsyncedObservationPhotos = hasPhotos
    ? observation.observationPhotos.filter( op => !op.wasSynced( ) )
    : [];

  // extract the actual photo objects
  const photosToAttach = unsyncedObservationPhotos?.map( op => {
    try {
      return op.photo;
    } catch ( accessError ) {
      if ( !accessError.message.match( /No object with key/ ) ) {
        throw accessError;
      }
      return null;
    }
  } );
  const unsyncedPhotos = photosToAttach.filter( photo => {
    // Skip photos with no uploadable local URI — trying to upload them would
    // hang because there is no file to read
    if ( !photo || isAlreadyUploaded( photo ) ) return false;
    return Photo.getLocalPhotoUri( photo.localFilePath ) != null;
  } ).flat() as RealmPhoto[];

  // get photos that have been synced but need updating
  const modifiedObservationPhotos = hasPhotos
    ? observation.observationPhotos.filter( op => op.wasSynced( ) && op.needsSync( ) )
    : [];

  const modifiedPhotosNeedingReupload = modifiedObservationPhotos
    .map( op => op.photo )
    .filter( photo => ObservationPhoto.needsPhotoReupload( photo )
      && Photo.getLocalPhotoUri( photo?.localFilePath ) != null );

  // get sounds that haven't been synced yet
  const hasSounds = observation.observationSounds?.length > 0;
  const unsyncedObservationSounds = hasSounds
    ? observation.observationSounds.filter( item => !item.wasSynced( ) )
    : [];

  // extract the actual sound objects
  const soundsToAttach = unsyncedObservationSounds?.map( os => {
    try {
      return os.sound;
    } catch ( accessError ) {
      if ( !accessError.message.match( /No object with key/ ) ) {
        throw accessError;
      }
      return null;
    }
  } );
  const unsyncedSounds = soundsToAttach.filter(
    // Sounds already on the server with no local file (e.g. moved over from another
    // observation) only need attaching
    sound => sound
      && !isAlreadyUploaded( sound )
      && Sound.getLocalSoundUri( sound.file_url ) != null,
  ).flat() as RealmSound[];

  return {
    unsyncedPhotos,
    unsyncedSounds,
    unsyncedObservationPhotos,
    modifiedObservationPhotos,
    modifiedPhotosNeedingReupload,
    unsyncedObservationSounds,
    alreadyUploadedCount: [...photosToAttach, ...soundsToAttach]
      .filter( isAlreadyUploaded ).length,
  };
};

const createMediaOperations = (
  mediaItems: {
    unsyncedPhotos?: RealmPhoto[] | null;
    unsyncedSounds?: RealmSound[] | null;
    unsyncedObservationPhotos?: RealmObservationPhoto[] | null;
    modifiedObservationPhotos?: RealmObservationPhoto[] | null;
    modifiedPhotosNeedingReupload?: RealmPhoto[] | null;
    unsyncedObservationSounds?: RealmObservationSound[] | null;
  },
  observationUUID: string | undefined | null,
  uploadAction: boolean,
) => {
  const operations: Operation[] = [];

  const unsyncedPhotos = mediaItems?.unsyncedPhotos || [];
  const unsyncedSounds = mediaItems?.unsyncedSounds || [];
  const unsyncedObservationPhotos = mediaItems?.unsyncedObservationPhotos || [];
  const modifiedObservationPhotos = mediaItems?.modifiedObservationPhotos || [];
  const modifiedPhotosNeedingReupload = mediaItems?.modifiedPhotosNeedingReupload || [];
  const unsyncedObservationSounds = mediaItems?.unsyncedObservationSounds || [];

  const photosToUpload = [
    ...unsyncedPhotos,
    ...modifiedPhotosNeedingReupload.filter(
      modifiedPhoto => !unsyncedPhotos.includes( modifiedPhoto ),
    ),
  ];

  if ( uploadAction && photosToUpload.length > 0 ) {
    photosToUpload.forEach( photo => {
      operations.push( {
        evidence: photo,
        type: "Photo" as EvidenceType,
        action: "upload" as ActionType,
        observationId: null,
        apiEndpoint: inatjs.photos.create,
      } );
    } );
  }

  if ( uploadAction && unsyncedSounds?.length > 0 ) {
    unsyncedSounds.forEach( sound => {
      operations.push( {
        evidence: sound,
        type: "Sound" as EvidenceType,
        action: "upload" as ActionType,
        observationId: null,
        apiEndpoint: inatjs.sounds.create,
      } );
    } );
  }

  // Only add attach operations if we have an observation UUID
  if ( !uploadAction && observationUUID ) {
    if ( unsyncedObservationPhotos?.length > 0 ) {
      unsyncedObservationPhotos.forEach( obsPhoto => {
        operations.push( {
          evidence: obsPhoto,
          type: "ObservationPhoto" as EvidenceType,
          action: "attach" as ActionType,
          observationId: observationUUID as number,
          apiEndpoint: inatjs.observation_photos.create,
        } );
      } );
    }

    if ( unsyncedObservationSounds?.length > 0 ) {
      unsyncedObservationSounds.forEach( obsSound => {
        operations.push( {
          evidence: obsSound,
          type: "ObservationSound" as EvidenceType,
          action: "attach" as ActionType,
          observationId: observationUUID as number,
          apiEndpoint: inatjs.observation_sounds.create,
        } );
      } );
    }

    if ( modifiedObservationPhotos?.length > 0 ) {
      modifiedObservationPhotos.forEach( modifiedPhoto => {
        operations.push( {
          evidence: modifiedPhoto,
          type: "ObservationPhoto" as EvidenceType,
          action: "update" as ActionType,
          observationId: observationUUID as number,
          apiEndpoint: inatjs.observation_photos.update,
        } );
      } );
    }
  }

  return operations;
};

// An unsynced photo whose file is gone can never upload: reading it hangs until
// the upload times out, on every attempt, so the whole observation stays stuck.
// Deleting a photo used to remove its file while leaving the saved record, so
// drop such records here; there is nothing left of them to send.
async function removeUnsyncedPhotosWithMissingFiles(
  observation: RealmObservation,
  realm: Realm,
): Promise<void> {
  const unsynced = ( observation?.observationPhotos || [] ).filter( op => !op.wasSynced( ) );
  if ( unsynced.length === 0 ) return;

  const missing: RealmObservationPhoto[] = [];
  await Promise.all( unsynced.map( async obsPhoto => {
    try {
      const { photo } = obsPhoto;
      // An uploaded photo only waits on its attach, which doesn't read the file.
      if ( photo?.id != null ) return;
      const uri = Photo.getLocalPhotoUri( photo?.localFilePath );
      if ( !uri ) return;
      if ( await exists( stripFilePrefix( uri ) ) === false ) missing.push( obsPhoto );
    } catch {
      // Unreadable record or file check: leave it to the upload's own handling.
    }
  } ) );
  if ( missing.length === 0 ) return;

  logger.warn(
    `Removing ${missing.length} photo(s) with missing files from observation `
    + `${observation.uuid} before upload`,
  );
  realm.write( ( ) => {
    missing.forEach( obsPhoto => {
      if ( obsPhoto.isValid?.( ) !== false ) realm.delete( obsPhoto );
    } );
  } );
}

async function uploadObservationMedia(
  observation: RealmObservation,
  options: UploadOptions,
  realm: Realm,
): Promise<MediaItems> {
  if ( !observation?.observationPhotos && !observation?.observationSounds ) {
    return {
      unsyncedObservationPhotos: [],
      modifiedObservationPhotos: [],
      modifiedPhotosNeedingReupload: [],
      unsyncedObservationSounds: [],
    };
  }

  await removeUnsyncedPhotosWithMissingFiles( observation, realm );

  const mediaItems = filterMediaForUpload( observation );

  // The progress total counts sending these files, which is already done
  const evidenceProgress = trackEvidenceUpload( observation.uuid );
  for ( let i = 0; i < mediaItems.alreadyUploadedCount; i += 1 ) evidenceProgress.uploaded( );

  // Create operations for just uploads (upload=true)
  const operations = createMediaOperations( mediaItems, null, true );

  if ( operations.length > 0 ) {
    const endUploadStats = beginUploadStats( observation.uuid );
    try {
      await processMediaOperations( operations, options, observation.uuid, realm );
    } finally {
      endUploadStats( );
    }
  }

  return {
    unsyncedObservationPhotos: mediaItems.unsyncedObservationPhotos,
    modifiedObservationPhotos: mediaItems.modifiedObservationPhotos,
    modifiedPhotosNeedingReupload: mediaItems.modifiedPhotosNeedingReupload,
    unsyncedObservationSounds: mediaItems.unsyncedObservationSounds,
  };
}

async function attachMediaToObservation(
  observationUUID: string,
  mediaItems: MediaItems,
  options: UploadOptions,
  realm: Realm,
  deferredMarks?: DeferredMarks,
): Promise<void> {
  // Make sure this happens *after* ObservationPhotos and ObservationSounds
  // are created so the observation doesn't appear uploaded until all its
  // media successfully uploads
  if ( !mediaItems.unsyncedObservationPhotos?.length
    && !mediaItems.modifiedObservationPhotos?.length
    && !mediaItems.unsyncedObservationSounds?.length ) {
    return;
  }

  // Create operations for just attachments (upload=false)
  const operations = createMediaOperations( mediaItems, observationUUID, false );

  // Process all operations in a single Promise.all
  if ( operations.length > 0 ) {
    await processMediaOperations(
      operations,
      options,
      observationUUID,
      realm,
      deferredMarks,
    );
  }
}

export {
  attachMediaToObservation,
  uploadObservationMedia,
};
