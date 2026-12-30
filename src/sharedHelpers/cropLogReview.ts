import { unlink } from "@dr.pogodin/react-native-fs";
import { Image, NativeModules } from "react-native";
import { deleteAnimalCrop } from "sharedHelpers/animalCropLog";
import { detectSubjectWithConfidenceNow } from "sharedHelpers/detectSubjectInImage";
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";
import createMmkvRecordStore, { CROP_LOG_REVIEW_MMKV_ID } from "sharedHelpers/mmkvRecordStore";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { isSameCrop } from "sharedHelpers/normalizedCropTypes";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import queueSubjectDetection, {
  prioritizeSubjectDetection,
} from "sharedHelpers/subjectDetectionQueue";

// What the detector makes of a logged photo, kept so ranking the crop log by
// how unlikely its labels are downloads and scores each photo only once.

// Bump when the detector's model changes, so photos are scored again
export const DETECTOR_VERSION = 2;

export interface CropLogDetection {
  crop: NormalizedCrop;
  confidence: number;
  width: number;
  height: number;
}

interface ReviewRecord {
  version?: number;
  detection?: CropLogDetection;
  // The label a person has confirmed; a different one needs checking again
  confirmed?: NormalizedCrop;
}

const store = createMmkvRecordStore<ReviewRecord>( CROP_LOG_REVIEW_MMKV_ID );
// Ranking reads every record every few seconds, so each is only parsed once
const records = new Map<string, ReviewRecord | undefined>( );
// An import crop's photo is a file of this app's, whose folder moves with every
// app update, so it goes by its name
const recordKey = ( url: string ) => ( url.startsWith( "file://" )
  ? url.slice( url.lastIndexOf( "/" ) + 1 )
  : url );
const getRecord = ( url: string ) => {
  if ( !records.has( url ) ) records.set( url, store.get( recordKey( url ) ) );
  return records.get( url );
};
const putRecord = ( url: string, record: ReviewRecord ) => {
  records.set( url, record );
  store.put( recordKey( url ), record );
};
// Read and scored since launch, whether or not that gave a detection worth
// keeping. A photo that couldn't be downloaded isn't, so it's tried again.
const tried = new Set<string>( );
// Downloading for the ranking when their photo came on screen
const wantedNow = new Set<string>( );
const inFlight = new Map<string, Promise<CropLogDetection | null>>( );

export const canRankCropLog = ( ) => !!( NativeModules as {
  ImageCropper?: { detectSubjectBounds?: unknown };
} ).ImageCropper?.detectSubjectBounds;

export const getCropLogDetection = ( url: string ): CropLogDetection | null => {
  const record = getRecord( url );
  return record?.version === DETECTOR_VERSION
    ? record.detection ?? null
    : null;
};

// For a photo the detector has already been through elsewhere. 0 is also what a
// failed detection gives, so that one isn't kept.
export const keepCropLogDetection = ( url: string, detection: CropLogDetection ) => {
  if ( detection.confidence > 0 ) {
    putRecord( url, { ...getRecord( url ), version: DETECTOR_VERSION, detection } );
  }
};

export const isCropLogChecked = ( url: string ) => (
  tried.has( url ) || !!getCropLogDetection( url )
);

export const isLabelConfirmed = ( url: string, label: NormalizedCrop ) => {
  const confirmed = getRecord( url )?.confirmed;
  return !!confirmed && isSameCrop( confirmed, label );
};

export const confirmLabel = ( url: string, {
  x, y, w, h,
}: NormalizedCrop ) => putRecord( url, {
  ...getRecord( url ),
  confirmed: {
    x, y, w, h,
  },
} );

export const removeCropLogEntry = ( url: string ) => {
  store.remove( recordKey( url ) );
  records.delete( url );
  deleteAnimalCrop( url );
};

// The part of a crop inside the photo. A label is logged clipped like this,
// while a detected square can run past the photo's edges.
export const visibleCrop = ( crop: NormalizedCrop ): NormalizedCrop => {
  const x = Math.max( 0, crop.x );
  const y = Math.max( 0, crop.y );
  return {
    x,
    y,
    w: Math.max( 0, Math.min( 1, crop.x + crop.w ) - x ),
    h: Math.max( 0, Math.min( 1, crop.y + crop.h ) - y ),
  };
};

const overlap = ( a: NormalizedCrop, b: NormalizedCrop ) => {
  const w = Math.min( a.x + a.w, b.x + b.w ) - Math.max( a.x, b.x );
  const h = Math.min( a.y + a.h, b.y + b.h ) - Math.max( a.y, b.y );
  if ( w <= 0 || h <= 0 ) return 0;
  return ( w * h ) / ( a.w * a.h + b.w * b.h - w * h );
};

// 0 to 1: how sure the detector is of a subject the label doesn't frame
export const labelSuspicion = ( label: NormalizedCrop, detection: CropLogDetection ) => (
  detection.confidence * ( 1 - overlap( label, visibleCrop( detection.crop ) ) )
);

const PHOTO_HOSTS = ["inaturalist-open-data.s3.amazonaws.com", "static.inaturalist.org"];
const PHOTO_HOST_PATTERN = /^https?:\/\/[^/]+/;
const GONE_STATUSES = [403, 404, 410];

// Photos move between the two hosts when their license changes, and the
// open data bucket answers 403 for one it doesn't have, so a photo is only
// gone when both hosts say so. Unsure (offline, server errors) is not gone.
const isPhotoGone = async ( url: string ) => {
  const statuses = await Promise.all( PHOTO_HOSTS.map( async host => {
    try {
      const response = await fetch(
        url.replace( PHOTO_HOST_PATTERN, `https://${host}` ),
        { method: "HEAD" },
      );
      return response.status;
    } catch {
      return 0;
    }
  } ) );
  return statuses.every( status => GONE_STATUSES.includes( status ) );
};

const detect = async (
  url: string,
  localUri: string,
): Promise<CropLogDetection | null> => {
  tried.add( url );
  try {
    const { width, height } = await new Promise<{ width: number; height: number }>(
      ( resolve, reject ) => {
        Image.getSize(
          localUri,
          ( w, h ) => resolve( { width: w, height: h } ),
          reject,
        );
      },
    );
    const { crop, confidence = 0 } = await detectSubjectWithConfidenceNow(
      localUri,
      width,
      height,
    );
    const detection = {
      crop, confidence, width, height,
    };
    keepCropLogDetection( url, detection );
    return detection;
  } catch {
    return null;
  }
};

const downloadAndDetect = async (
  url: string,
  inAdvance: boolean,
  key: string,
): Promise<CropLogDetection | null> => {
  let localUri: string;
  try {
    localUri = await ensureLocalImageForCrop( url );
  } catch {
    // Nothing to check the label against, or to train on
    if ( await isPhotoGone( url ) ) removeCropLogEntry( url );
    return null;
  }
  try {
    // Only the detection waits its turn, for the memory it takes. Downloads
    // are what's slow, and holding a turn during one kept the detector idle.
    return await queueSubjectDetection( ( ) => detect( url, localUri ), {
      inAdvance: inAdvance && !wantedNow.has( url ),
      key,
    } );
  } finally {
    // Ranking goes through the whole log, which would otherwise leave hundreds
    // of MB of downloads behind. An import crop's photo isn't a download.
    if ( localUri !== url ) unlink( stripFilePrefix( localUri ) ).catch( ( ) => {} );
  }
};

// Null when the photo couldn't be read. Removes the entry when its photo no
// longer exists on iNaturalist.
export const detectForCropLog = (
  url: string,
  { inAdvance = false }: { inAdvance?: boolean } = {},
): Promise<CropLogDetection | null> => {
  const known = getCropLogDetection( url );
  if ( known ) return Promise.resolve( known );
  const key = `cropLog/${url}`;
  const running = inFlight.get( url );
  if ( running ) {
    if ( !inAdvance ) {
      wantedNow.add( url );
      prioritizeSubjectDetection( key );
    }
    return running;
  }
  const promise = downloadAndDetect( url, inAdvance, key )
    .finally( ( ) => {
      inFlight.delete( url );
      wantedNow.delete( url );
    } );
  inFlight.set( url, promise );
  return promise;
};
