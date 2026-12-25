import remove from "lodash/remove";
import type { RealmObservation } from "realmModels/types";
import { getTunable } from "sharedHelpers/tunableParams";
import filterDirtyPos from "uploaders/dataTransformation/filterDirtyPos";
import type { StateCreator } from "zustand";

export const UPLOAD_CANCELLED = "cancelled";
export const UPLOAD_PENDING = "pending";
export const UPLOAD_COMPLETE = "complete";
export const UPLOAD_IN_PROGRESS = "in-progress";

export const MAX_CONCURRENT_UPLOADS = getTunable( "maxConcurrentUploads" );

type UploadStatus = typeof UPLOAD_PENDING
  | typeof UPLOAD_IN_PROGRESS
  | typeof UPLOAD_COMPLETE
  | typeof UPLOAD_CANCELLED;

interface TotalUploadProgress {
  uuid: string;
  currentIncrements: number;
  totalIncrements: number;
  totalProgress: number;
}

interface UploadObservationsState {
  abortController: AbortController | null;
  // In-flight uploads, keyed by UUID. Items stay in uploadQueue until done.
  activeUploads: Record<string, RealmObservation>;
  errorsByUuid: object;
  // Uuids whose upload created them on the server this launch (not persisted), so small grid
  // sections can keep them pinned until a cached page includes them
  firstUploadUuids: string[];
  multiError: string | null;
  initialNumObservationsInQueue: number;
  numUploadsAttempted: number;
  // Uuids the last sync left out because they're incomplete. Listed first in My Observations, with
  // what's missing. Persisted, and only replaced by the next sync, so clearing uploads keeps them
  skippedUploadUuids: string[];
  totalToolbarIncrements: number;
  totalToolbarProgress: number;
  totalUploadProgress: TotalUploadProgress[];
  uploadQueue: string[];
  uploadStatus: UploadStatus;
}

interface UploadObservationsActions {
  resetUploadObservationsSlice: ( ) => void;
  addUploadError: ( error: string, obsUUID: string ) => void;
  addFirstUploadUuid: ( uuid: string ) => void;
  stopAllUploads: ( ) => void;
  setCannotUploadObservations: ( ) => void;
  setStartUploadObservations: ( ) => void;
  setSkippedUploadUuids: ( uuids: string[] ) => void;
  completeUploads: ( ) => void;
  updateTotalUploadProgress: ( uuid: string, increment: number ) => void;
  setUploadStatus: ( uploadStatus: UploadStatus ) => void;
  addToUploadQueue: ( uuids: string | string[] ) => void;
  removeFromUploadQueue: ( ) => void;
  setCurrentUpload: ( observation: RealmObservation ) => void;
  setTotalToolbarIncrements: ( queuedObservations: RealmObservation[] ) => void;
  addTotalToolbarIncrements: ( observation: RealmObservation | null ) => void;
  removeDeletedObsFromUploadQueue: ( uuid: string ) => void;
  getTotalUploadErrors: ( ) => number;
  getNumUploadedWithoutErrors: ( ) => number;
  getCompletedUploads: ( ) => number;
}

export type UploadObservationsSlice = UploadObservationsState & UploadObservationsActions;

const DEFAULT_STATE: UploadObservationsState = {
  abortController: null,
  activeUploads: {},
  errorsByUuid: {},
  firstUploadUuids: [],
  // Single error caught during multiple obs upload
  multiError: null,
  skippedUploadUuids: [],
  initialNumObservationsInQueue: 0,
  // Increments even if there was an error, so here "attempted" means we tried
  // to upload it, not that it succeeded
  numUploadsAttempted: 0,
  totalToolbarIncrements: 0,
  totalToolbarProgress: 0,
  totalUploadProgress: [],
  uploadQueue: [],
  uploadStatus: UPLOAD_PENDING,
};

const countEvidenceIncrements = (
  upload: RealmObservation | null,
  evidence: "observationPhotos" | "observationSounds",
): number => {
  const evidenceToUpload = upload?.[evidence];
  if ( evidenceToUpload && evidenceToUpload.length > 0 ) {
    const evidenceNeedsSync = evidenceToUpload
      .filter( e => !e.wasSynced( ) ).length;
    // the uploader only sends an update (a half increment) for previously synced
    // photos that changed; previously synced sounds are never updated
    const evidenceNeedsUpdate = evidence === "observationPhotos"
      ? evidenceToUpload.filter( e => e.wasSynced( ) && e.needsSync( ) ).length
      : 0;
    return evidenceNeedsSync + ( evidenceNeedsUpdate / 2 );
  }
  return 0;
};

const countProjectAttachmentIncrements = (
  upload: RealmObservation | null,
): number => {
  if ( !upload ) {
    return 0;
  }
  return filterDirtyPos( upload ).length > 0
    ? 1
    : 0;
};

const countTotalIncrements = ( upload: RealmObservation | null ): number => 1
  + countEvidenceIncrements( upload, "observationPhotos" )
  + countEvidenceIncrements( upload, "observationSounds" )
  + countProjectAttachmentIncrements( upload );

const createUploadProgressObj = ( upload: RealmObservation, increment: number ) => ( {
  uuid: upload.uuid,
  currentIncrements: increment,
  totalIncrements: countTotalIncrements( upload ),
} );

const countMappedIncrements = ( list: number[] ): number => list.reduce(
  ( count, current ) => count + Number( current ),
  0,
);

const setCurrentToolbarIncrements = (
  totalUploadProgress: TotalUploadProgress[],
): number => countMappedIncrements(
  totalUploadProgress.map( u => u.currentIncrements ),
);

const calculateTotalToolbarIncrements = (
  uploads: ( RealmObservation | null )[],
): number => countMappedIncrements(
  uploads.map( u => countTotalIncrements( u ) ),
);

const setTotalToolbarProgress = (
  totalToolbarIncrements: number,
  totalUploadProgress: TotalUploadProgress[],
): number => (
  totalToolbarIncrements > 0
    ? setCurrentToolbarIncrements( totalUploadProgress ) / totalToolbarIncrements
    : 0
);

const createUploadObservationsSlice: StateCreator<UploadObservationsSlice> = ( set, get ) => ( {
  ...DEFAULT_STATE,
  resetUploadObservationsSlice: ( ) => {
    // Preserve the abortController just in case something might try and use it
    const { abortController } = get( );
    const defaultStateWithController = {
      abortController,
      activeUploads: {},
      errorsByUuid: {},
      multiError: null,
      initialNumObservationsInQueue: 0,
      numUploadsAttempted: 0,
      totalToolbarIncrements: 0,
      totalToolbarProgress: 0,
      totalUploadProgress: [],
      uploadQueue: [],
      uploadStatus: UPLOAD_PENDING,
    };

    return set( defaultStateWithController );
  },
  addUploadError: ( error, obsUUID ) => set( state => ( {
    errorsByUuid: {
      ...state.errorsByUuid,
      [obsUUID]: [
        ...( state.errorsByUuid[obsUUID] || [] ),
        error,
      ],
    },
    multiError: error,
  } ) ),
  addFirstUploadUuid: uuid => set( state => ( {
    firstUploadUuids: state.firstUploadUuids.includes( uuid )
      ? state.firstUploadUuids
      : [...state.firstUploadUuids, uuid],
  } ) ),
  stopAllUploads: ( ) => {
    const { abortController } = get( );
    abortController?.abort();

    const cancelledStateWithController = {
      // Preserve the abort controller in case in might still get used. It
      // should only get regenerated when the uploads start
      abortController,
      activeUploads: {},
      errorsByUuid: {},
      multiError: null,
      initialNumObservationsInQueue: 0,
      numUploadsAttempted: 0,
      totalToolbarIncrements: 0,
      totalToolbarProgress: 0,
      totalUploadProgress: [],
      uploadQueue: [],
      uploadStatus: UPLOAD_CANCELLED,
    };

    return set( cancelledStateWithController );
  },
  // Sets state to indicate that upload is needed without necessarily
  // resetting the state, as there might still be observations to upload
  setCannotUploadObservations: ( ) => set( { uploadStatus: UPLOAD_PENDING } ),
  // Sets the state to start uploading observations
  setStartUploadObservations: ( ) => set( {
    // Make a new abort controller for this upload session
    abortController: new AbortController( ),
    uploadStatus: UPLOAD_IN_PROGRESS,
  } ),
  setSkippedUploadUuids: skippedUploadUuids => set( { skippedUploadUuids } ),
  completeUploads: ( ) => set( { uploadStatus: UPLOAD_COMPLETE } ),
  updateTotalUploadProgress: ( uuid: string, increment: number ) => set( state => {
    const {
      activeUploads,
      totalToolbarIncrements,
      totalUploadProgress: existingTotalUploadProgress,
    } = state;
    // Zustand does *not* make deep copies when making supposedly immutable
    // state changes, so for nested objects like this, we need to create a
    // new object explicitly.
    // https://github.com/pmndrs/zustand/blob/main/docs/guides/immutable-state-and-merging.md#nested-objects
    const totalUploadProgress = existingTotalUploadProgress
      ? [...existingTotalUploadProgress]
      : [];
    const currentObsProgressObj = totalUploadProgress.find( o => o.uuid === uuid );
    const activeObservation = activeUploads[uuid];
    if ( !currentObsProgressObj && activeObservation ) {
      const progressObj = createUploadProgressObj(
        activeObservation,
        increment,
      );
      totalUploadProgress.push( progressObj );
    } else if ( currentObsProgressObj ) {
      currentObsProgressObj.currentIncrements += increment;
    }
    const obsProgressObj = totalUploadProgress.find( o => o.uuid === uuid );
    if ( obsProgressObj ) {
      obsProgressObj.totalProgress = (
        obsProgressObj.currentIncrements / obsProgressObj.totalIncrements
      );
    }
    return {
      totalUploadProgress,
      totalToolbarProgress: setTotalToolbarProgress( totalToolbarIncrements, totalUploadProgress ),
    };
  } ),
  setUploadStatus: ( uploadStatus: UploadStatus ) => set( ( ) => ( {
    uploadStatus,
  } ) ),
  addToUploadQueue: ( uuids: string | string[] ) => set( state => {
    const uploadQueue = typeof uuids === "string"
      ? [uuids, ...state.uploadQueue]
      : state.uploadQueue.concat( uuids );
    return ( {
      uploadQueue,
      initialNumObservationsInQueue: state.initialNumObservationsInQueue
        + ( typeof uuids === "string"
          ? 1
          : uuids.length ),
    } );
  } ),
  // Marks an observation as in-flight. The UUID stays in uploadQueue until finishUpload.
  startActiveUpload: ( uuid: string, observation: RealmObservation ) => set( state => ( {
    activeUploads: { ...state.activeUploads, [uuid]: observation },
    numUploadsAttempted: state.numUploadsAttempted + 1,
    // Uploading after all, by its own upload button or because it's since been completed
    skippedUploadUuids: state.skippedUploadUuids.includes( uuid )
      ? state.skippedUploadUuids.filter( u => u !== uuid )
      : state.skippedUploadUuids,
  } ) ),
  // Removes a completed/failed observation from activeUploads and uploadQueue.
  finishUpload: ( uuid: string ) => set( state => {
    const activeUploads = { ...state.activeUploads };
    delete activeUploads[uuid];
    return {
      activeUploads,
      uploadQueue: state.uploadQueue.filter( u => u !== uuid ),
    };
  } ),
  setTotalToolbarIncrements: queuedObservations => set( ( ) => ( {
    totalToolbarIncrements: calculateTotalToolbarIncrements( queuedObservations ),
  } ) ),
  addTotalToolbarIncrements: observation => set( state => {
    const { totalToolbarIncrements: previousToolbarIncrements } = state;

    const additionalToolbarIncrements = calculateTotalToolbarIncrements( [observation] );

    return ( {
      totalToolbarIncrements: previousToolbarIncrements + additionalToolbarIncrements,
    } );
  } ),
  removeDeletedObsFromUploadQueue: uuid => set( state => {
    const {
      initialNumObservationsInQueue,
      numUploadsAttempted,
      totalToolbarIncrements,
      totalUploadProgress: existingTotalUploadProgress,
      uploadQueue,
      activeUploads: existingActiveUploads,
    } = state;
    // Zustand does *not* make deep copies when making supposedly immutable
    // state changes, so for nested objects like this, we need to create a
    // new object explicitly.
    // https://github.com/pmndrs/zustand/blob/main/docs/guides/immutable-state-and-merging.md#nested-objects
    const totalUploadProgress = existingTotalUploadProgress
      ? [...existingTotalUploadProgress]
      : [];
    const observation = totalUploadProgress.find( o => o.uuid === uuid );
    observation.totalProgress = observation.totalIncrements;
    observation.currentIncrements = observation.totalIncrements;

    // return the new queue without the uuid of the object already deleted remotely
    const queueWithDeleted = remove( uploadQueue, uuidInQueue => uuidInQueue !== uuid );

    const activeUploads = { ...existingActiveUploads };
    delete activeUploads[uuid];

    return ( {
      uploadQueue: queueWithDeleted,
      activeUploads,
      totalUploadProgress,
      totalToolbarProgress: setTotalToolbarProgress( totalToolbarIncrements, totalUploadProgress ),
      uploadStatus: numUploadsAttempted === initialNumObservationsInQueue
        ? UPLOAD_COMPLETE
        : UPLOAD_IN_PROGRESS,
    } );
  } ),
  getTotalUploadErrors: () => Object.keys( get().errorsByUuid ).length,
  getNumUploadedWithoutErrors: () => get().numUploadsAttempted - get().getTotalUploadErrors(),
  getCompletedUploads: () => {
    const uploads = get().numUploadsAttempted;
    const errors = get().getTotalUploadErrors();
    const inFlight = Object.keys( get().activeUploads ).length;

    // An upload is considered complete if:
    // 1. It was attempted (increments numUploadsAttempted)
    // 2. It's no longer in-flight (removed from activeUploads)
    // 3. It didn't error (not counted in errorsByUuid)
    return Math.max( 0, uploads - inFlight - errors );
  },
} );

export default createUploadObservationsSlice;
