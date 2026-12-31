import { mkdir, readFile, unlink } from "@dr.pogodin/react-native-fs";
import NetInfo from "@react-native-community/netinfo";
import { cropSourcesPath, importCropsPath } from "appConstants/paths";
import { isCurrentUser } from "components/LoginSignUp/AuthenticationService";
import { NativeModules } from "react-native";
import Config from "react-native-config";
import {
  DETECTOR_VERSION, keepCropLogDetection, visibleCrop,
} from "sharedHelpers/cropLogReview";
import withCurrentContainerPaths from "sharedHelpers/currentContainerPaths";
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";
import imageFileSize from "sharedHelpers/imageFileSize";
import { log } from "sharedHelpers/logger";
import createMmkvRecordStore from "sharedHelpers/mmkvRecordStore";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { isSameCrop } from "sharedHelpers/normalizedCropTypes";
import type { CropDetection } from "sharedHelpers/prepareCropSource";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import { libraryUriForDevicePhoto } from "sharedHelpers/usbStaging";
import * as uuid from "uuid";

// ben142's crops of photos being imported, with a detection-sized copy of each
// uncropped photo, to train the subject detector on (scripts/pull_logs.py). The
// crop log can't have them: what iNaturalist gets is already cropped. They go
// to Firebase paths that, unlike the crop log, can't be read publicly. The copy
// stays on the phone too, for the crop log viewer to show, correct and delete.
//
// Only call saveImportCrop for a crop a person confirmed: one the detector made
// by itself (frameUncroppedGroupPhotos) would train it on its own output.

const logger = log.extend( "importCropSamples" );

// Firebase stores 1 GB for free, about half of it already taken by the app log.
// At ~0.2 MB each these keep within it. Crops that correct the detector teach
// it more than ones that accept what it suggested. To collect another batch,
// clear the last one from Firebase and bump BATCH.
const BATCH = 1;
export const SAMPLE_LIMITS = { corrected: 1000, accepted: 500 };
type Kind = keyof typeof SAMPLE_LIMITS;

interface Sample {
  id: string;
  batch: number;
  kind: Kind;
  // As confirmed, and as the cropper opened on it
  crop: NormalizedCrop;
  startCrop: NormalizedCrop;
  detection: CropDetection;
  detectorVersion: number;
  width: number;
  height: number;
  // Crops made without leaving the cropper
  session: string;
  takenAt?: number;
  croppedAt: number;
  imageSent?: boolean;
  // Whether the photo's copy is on this phone. Batch 1's first ones were
  // deleted once sent.
  imageKept?: boolean;
}

// By the photo's uri on this device, so cropping it again corrects its sample.
// Never sent.
const samples = createMmkvRecordStore<Sample>( "import-crop-samples" );
// Keys of samples Firebase doesn't have yet, as they are now
const unsent = createMmkvRecordStore<true>( "import-crop-unsent" );
// Ids of samples deleted here that Firebase may still have
const undeleted = createMmkvRecordStore<true>( "import-crop-undeleted" );
const counts = createMmkvRecordStore<number>( "import-crop-counts" );

const imagePath = ( id: string ) => `${importCropsPath}/${id}.jpg`;
const imageUri = ( id: string ) => `file://${imagePath( id )}`;

const listeners = new Set<( ) => void>( );
const notify = ( ) => listeners.forEach( listener => listener( ) );
export const subscribeImportCrops = ( listener: ( ) => void ): ( ) => void => {
  listeners.add( listener );
  return ( ) => listeners.delete( listener );
};

const countKey = ( kind: Kind ) => `${BATCH}/${kind}`;
const addToCount = ( kind: Kind, n: number ) => {
  counts.put( countKey( kind ), ( counts.get( countKey( kind ) ) ?? 0 ) + n );
};

// A null body deletes
const put = async ( path: string, body: object | null ) => {
  // Silent, as an echo of what was written counts as a download
  const response = await fetch( `${Config.CROP_LOG_FIREBASE_URL}/${path}.json?print=silent`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify( body ),
  } );
  if ( !response.ok ) throw new Error( `Firebase answered ${response.status}` );
};

const sendSample = async ( key: string ) => {
  const sample = samples.get( key );
  if ( !sample ) {
    unsent.remove( key );
    return;
  }
  const {
    id, imageSent, imageKept: _imageKept, ...label
  } = sample;
  if ( !imageSent ) {
    const imageBase64 = await readFile( imagePath( id ), "base64" ).catch( ( ) => null );
    if ( !imageBase64 ) {
      unsent.remove( key );
      samples.remove( key );
      addToCount( sample.kind, -1 );
      return;
    }
    // Before the label, so a label always has its image
    await put( `import_crop_images/${id}`, { imageBase64 } );
    const latest = samples.get( key );
    // Deleted meanwhile, which leaves its photo to sendDeletion
    if ( latest?.id !== id ) return;
    samples.put( key, { ...latest, imageSent: true, imageKept: true } );
  }
  await put( `import_crops/${id}`, label );
  // Unless it was cropped again meanwhile
  if ( samples.get( key )?.croppedAt === sample.croppedAt ) unsent.remove( key );
};

const sendDeletion = async ( id: string ) => {
  // The label first, so a label always has its image
  await put( `import_crops/${id}`, null );
  await put( `import_crop_images/${id}`, null );
  undeleted.remove( id );
};

export const countUnsentImportCrops = ( ) => Object.keys( unsent.loadAll( ) ).length
  + Object.keys( undeleted.loadAll( ) ).length;

let sending: Promise<void> | null = null;

const sendUnsent = async ( ) => {
  if ( !Config.CROP_LOG_FIREBASE_URL ) return;
  const keys = Object.keys( unsent.loadAll( ) );
  const hasDeletions = Object.keys( undeleted.loadAll( ) ).length > 0;
  if ( !( keys.length || hasDeletions ) || ( await NetInfo.fetch( ) ).type !== "wifi" ) return;
  // One at a time: each sends an image
  for ( const key of keys ) {
    // eslint-disable-next-line no-await-in-loop
    await sendSample( key );
  }
  // Read after the samples are sent, for any deleted while they were
  for ( const id of Object.keys( undeleted.loadAll( ) ) ) {
    // eslint-disable-next-line no-await-in-loop
    await sendDeletion( id );
  }
};

// Sends what Firebase doesn't have yet, over Wi-Fi. What fails is tried again
// after the next crop, or when the app is next left.
export const sendImportCrops = ( ): Promise<void> => {
  sending ??= sendUnsent( )
    .catch( error => logger.info( `Import crops not sent: ${error}` ) )
    .finally( ( ) => {
      sending = null;
    } );
  return sending;
};

const relabel = ( key: string, sample: Sample, crop: NormalizedCrop ) => {
  samples.put( key, {
    ...sample,
    crop,
    kind: isSameCrop( visibleCrop( sample.startCrop ), crop )
      ? "accepted"
      : "corrected",
    croppedAt: Date.now( ),
  } );
  unsent.put( key, true );
  notify( );
};

const findByUri = ( uri: string ) => Object.entries( samples.loadAll( ) )
  .find( ( [, { id }] ) => imageUri( id ) === uri );

export const isImportCropUri = ( uri: string ) => uri.startsWith( `file://${importCropsPath}/` );

// Those whose photo is on this phone, by its uri
export const getImportCrops = ( ) => Object.values( samples.loadAll( ) )
  .filter( ( { imageKept } ) => imageKept )
  .map( ( { id, crop, croppedAt } ) => ( {
    url: imageUri( id ), ...crop, savedAt: croppedAt,
  } ) );

export const relabelImportCrop = ( uri: string, crop: NormalizedCrop ) => {
  const found = findByUri( uri );
  if ( !found ) return;
  relabel( ...found, crop );
  sendImportCrops( );
};

export const deleteImportCrop = ( uri: string ) => {
  const found = findByUri( uri );
  if ( !found ) return;
  const [key, { id, batch, kind }] = found;
  undeleted.put( id, true );
  samples.remove( key );
  unsent.remove( key );
  if ( batch === BATCH ) addToCount( kind, -1 );
  unlink( imagePath( id ) ).catch( ( ) => undefined );
  notify( );
  sendImportCrops( );
};

interface SavesDetectionCopy {
  saveDetectionCopy?: ( inputPath: string, outputPath: string ) => Promise<void>;
}
const nativeCropper = ( ) => ( NativeModules as {
  ImageCropper?: SavesDetectionCopy;
} ).ImageCropper;

// The viewer reads and sorts its whole log again each time it's told (4 MB:
// over 100 of 121 JS samples in one burst, Dec 30), so photos recovered close
// together are told of once
const RECOVERED_NOTIFY_MS = 5000;
let recoveredTimer: ReturnType<typeof setTimeout> | null = null;
const notifyRecovered = ( ) => {
  recoveredTimer ??= setTimeout( ( ) => {
    recoveredTimer = null;
    notify( );
  }, RECOVERED_NOTIFY_MS );
};
const notifyRecoveredNow = ( ) => {
  if ( !recoveredTimer ) return;
  clearTimeout( recoveredTimer );
  recoveredTimer = null;
  notify( );
};

// Copies again a photo whose copy was deleted once sent, if it's still on the
// phone
const recoverImage = async ( key: string, { id, width, height }: Sample ) => {
  const source = libraryUriForDevicePhoto( withCurrentContainerPaths( key ) );
  const localUri = await ensureLocalImageForCrop( source, "original" );
  try {
    const size = await imageFileSize( localUri );
    // Photos may only have it cropped, which its label wouldn't fit
    if ( !size || Math.abs( size.w / size.h - width / height ) > 0.01 ) return;
    await mkdir( importCropsPath );
    await nativeCropper( )?.saveDetectionCopy?.( localUri, imagePath( id ) );
  } finally {
    const path = stripFilePrefix( localUri );
    if ( path.startsWith( `${cropSourcesPath}/` ) ) await unlink( path ).catch( ( ) => undefined );
  }
  const latest = samples.get( key );
  if ( latest?.id !== id ) return;
  samples.put( key, { ...latest, imageKept: true } );
  notifyRecovered( );
};

let recovering = false;
export const recoverImportCropImages = async ( ) => {
  if ( recovering || !nativeCropper( )?.saveDetectionCopy ) return;
  recovering = true;
  for ( const [key, sample] of Object.entries( samples.loadAll( ) ) ) {
    if ( !sample.imageKept ) {
      // One at a time: each decodes a whole photo. One no longer on the phone
      // fails, and stays out of the viewer.
      // eslint-disable-next-line no-await-in-loop
      await recoverImage( key, sample ).catch( ( ) => undefined );
    }
  }
  notifyRecoveredNow( );
  recovering = false;
};

interface ImportCrop {
  photoKey: string;
  // The uncropped photo
  sourceUri: string;
  size: { w: number; h: number };
  crop: NormalizedCrop;
  startCrop?: NormalizedCrop;
  // Undefined when the detector didn't run, as for a photo cropped before
  detection?: CropDetection;
  // Sized by the upload-size button rather than to the subject
  uploadSized: boolean;
  session: string;
  takenAt?: number;
}

const save = async ( {
  photoKey, sourceUri, size, crop, startCrop, detection, uploadSized, session, takenAt,
}: ImportCrop ) => {
  if ( uploadSized ) return;
  const known = samples.get( photoKey );
  if ( known ) {
    if ( isSameCrop( known.crop, crop ) ) return;
    relabel( photoKey, known, crop );
    return;
  }
  const cropper = nativeCropper( );
  if ( !detection || !startCrop || !cropper?.saveDetectionCopy ) return;
  const kind: Kind = isSameCrop( visibleCrop( startCrop ), crop )
    ? "accepted"
    : "corrected";
  if ( ( counts.get( countKey( kind ) ) ?? 0 ) >= SAMPLE_LIMITS[kind] ) return;
  if ( !( await isCurrentUser( "ben142" ) ) ) return;
  const id = uuid.v4( );
  await mkdir( importCropsPath );
  await cropper.saveDetectionCopy( sourceUri, imagePath( id ) );
  samples.put( photoKey, {
    id,
    batch: BATCH,
    kind,
    crop,
    startCrop,
    detection,
    detectorVersion: DETECTOR_VERSION,
    width: size.w,
    height: size.h,
    session,
    takenAt,
    croppedAt: Date.now( ),
    imageKept: true,
  } );
  unsent.put( photoKey, true );
  addToCount( kind, 1 );
  // The viewer needn't detect it again
  if ( detection.crop ) {
    keepCropLogDetection( imageUri( id ), {
      crop: detection.crop,
      confidence: detection.confidence,
      width: size.w,
      height: size.h,
    } );
  }
  notify( );
};

// One after another, so two crops can't both take a batch's last place
let saving: Promise<void> = Promise.resolve( );

// Resolves, whether or not the crop was kept, once sourceUri is done with.
export const saveImportCrop = ( importCrop: ImportCrop ): Promise<void> => {
  saving = saving
    .then( ( ) => save( importCrop ) )
    .then( ( ) => { sendImportCrops( ); } )
    .catch( error => logger.warn( "Could not keep an import crop", error ) );
  return saving;
};
