import { mkdir, readFile, unlink } from "@dr.pogodin/react-native-fs";
import NetInfo from "@react-native-community/netinfo";
import { importCropsPath } from "appConstants/paths";
import { isCurrentUser } from "components/LoginSignUp/AuthenticationService";
import { NativeModules } from "react-native";
import Config from "react-native-config";
import { DETECTOR_VERSION, visibleCrop } from "sharedHelpers/cropLogReview";
import { log } from "sharedHelpers/logger";
import createMmkvRecordStore from "sharedHelpers/mmkvRecordStore";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { isSameCrop } from "sharedHelpers/normalizedCropTypes";
import type { CropDetection } from "sharedHelpers/prepareCropSource";
import * as uuid from "uuid";

// ben142's crops of photos being imported, with a detection-sized copy of each
// uncropped photo, to train the subject detector on (scripts/pull_logs.py). The
// crop log can't have them: what iNaturalist gets is already cropped. They go
// to Firebase paths that, unlike the crop log, can't be read publicly.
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
}

// By the photo's uri on this device, so cropping it again corrects its sample.
// Never sent.
const samples = createMmkvRecordStore<Sample>( "import-crop-samples" );
// Keys of samples Firebase doesn't have yet, as they are now
const unsent = createMmkvRecordStore<true>( "import-crop-unsent" );
const counts = createMmkvRecordStore<number>( "import-crop-counts" );

const imagePath = ( id: string ) => `${importCropsPath}/${id}.jpg`;
const countKey = ( kind: Kind ) => `${BATCH}/${kind}`;
const addToCount = ( kind: Kind, n: number ) => {
  counts.put( countKey( kind ), ( counts.get( countKey( kind ) ) ?? 0 ) + n );
};

const put = async ( path: string, body: object ) => {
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
  const { id, imageSent, ...label } = sample;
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
    samples.put( key, { ...( samples.get( key ) ?? sample ), imageSent: true } );
    await unlink( imagePath( id ) ).catch( ( ) => undefined );
  }
  await put( `import_crops/${id}`, label );
  // Unless it was cropped again meanwhile
  if ( samples.get( key )?.croppedAt === sample.croppedAt ) unsent.remove( key );
};

let sending: Promise<void> | null = null;

const sendUnsent = async ( ) => {
  if ( !Config.CROP_LOG_FIREBASE_URL ) return;
  const keys = Object.keys( unsent.loadAll( ) );
  if ( !keys.length || ( await NetInfo.fetch( ) ).type !== "wifi" ) return;
  // One at a time: each sends an image
  for ( const key of keys ) {
    // eslint-disable-next-line no-await-in-loop
    await sendSample( key );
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
    samples.put( photoKey, {
      ...known,
      crop,
      kind: isSameCrop( visibleCrop( known.startCrop ), crop )
        ? "accepted"
        : "corrected",
      croppedAt: Date.now( ),
    } );
    unsent.put( photoKey, true );
    return;
  }
  const { ImageCropper } = NativeModules as {
    ImageCropper?: {
      saveDetectionCopy?: ( inputPath: string, outputPath: string ) => Promise<void>;
    };
  };
  if ( !detection || !startCrop || !ImageCropper?.saveDetectionCopy ) return;
  const kind: Kind = isSameCrop( visibleCrop( startCrop ), crop )
    ? "accepted"
    : "corrected";
  if ( ( counts.get( countKey( kind ) ) ?? 0 ) >= SAMPLE_LIMITS[kind] ) return;
  if ( !( await isCurrentUser( "ben142" ) ) ) return;
  const id = uuid.v4( );
  await mkdir( importCropsPath );
  await ImageCropper.saveDetectionCopy( sourceUri, imagePath( id ) );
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
  } );
  unsent.put( photoKey, true );
  addToCount( kind, 1 );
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
