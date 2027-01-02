import { GRID_SUBJECT_MIN_CONFIDENCE, UPLOAD_MAX_DIMENSION } from "appConstants/limits";
import { NativeModules } from "react-native";
import { log } from "sharedHelpers/logger";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import type { NormalizedBounds } from "sharedHelpers/subjectBoundsToNormalizedCrop";
import { subjectBoundsToNormalizedCrop } from "sharedHelpers/subjectBoundsToNormalizedCrop";
import queueSubjectDetection from "sharedHelpers/subjectDetectionQueue";

const logger = log.extend( "detectSubjectInImage" );

// Bounds as the native detector returns them, with how long it took: in all,
// per run of the model (drawing its input included): two on every photo, then
// up to two more on windows aimed at what those found, while it isn't sure.
export interface DetectedBounds extends NormalizedBounds {
  // The fused box's confidence: its views' summed scores over the view count
  confidence?: number;
  detectMs?: number;
  viewMs?: number[];
  // Whether CoreML ran the model every time, rather than the CPU
  onCoreML?: boolean;
  // Once per phone, model and iOS version: how the detector did on CoreML beside
  // the CPU, over the last few dozen photos (SubjectModelTrial.h)
  coreMLTrial?: Record<string, unknown>;
  // Once per launch after that: how opening it went, with the memory used
  coreMLOpened?: Record<string, unknown>;
}

interface ImageCropperModule {
  detectSubjectBounds: ( inputPath: string ) => Promise<DetectedBounds | null>;
  // On a web photo, read through the image cache (iOS)
  detectSubjectInPhoto?: ( uri: string ) => Promise<{
    imageWidth: number;
    imageHeight: number;
    bounds: DetectedBounds | null;
  }>;
}

// Detection runs for every tile of a photo grid, so timings are summarized
// every TIMING_BATCH detections rather than logged one by one
const TIMING_BATCH = 100;
let timings: DetectedBounds[] = [];

const mean = ( values: number[] ) => Math.round(
  values.reduce( ( sum, v ) => sum + v, 0 ) / Math.max( values.length, 1 ),
);

export const logSubjectDetectionTiming = ( bounds: DetectedBounds | null ) => {
  if ( bounds?.coreMLTrial ) {
    logger.infoWithExtra( "subject_coreml_trial", bounds.coreMLTrial );
  }
  if ( bounds?.coreMLOpened ) {
    logger.infoWithExtra( "subject_coreml_open", bounds.coreMLOpened );
  }
  if ( bounds?.detectMs === undefined ) {
    return;
  }
  timings.push( bounds );
  if ( timings.length < TIMING_BATCH ) {
    return;
  }
  const batch = timings;
  timings = [];
  const detectMs = batch.map( b => b.detectMs as number );
  const views = Math.max( ...batch.map( b => b.viewMs?.length || 0 ) );
  logger.infoWithExtra( "subject_detection_timing", {
    count: batch.length,
    onCoreML: batch.filter( b => b.onCoreML ).length,
    meanMs: mean( detectMs ),
    maxMs: Math.max( ...detectMs ),
    belowGridConfidence: batch.filter(
      b => ( b.confidence ?? 0 ) < GRID_SUBJECT_MIN_CONFIDENCE,
    ).length,
    meanRuns: batch.reduce( ( sum, b ) => sum + ( b.viewMs?.length || 0 ), 0 ) / batch.length,
    // Of the photos that needed that run
    meanViewMs: Array.from( { length: views }, ( _, i ) => mean(
      batch.flatMap( b => ( b.viewMs?.[i] === undefined
        ? []
        : [b.viewMs[i]] ) ),
    ) ),
  } );
};

// When the detector finds no subject at all, the photo is shown whole rather
// than cut to a centered square that may hide whatever is in it.
const WHOLE_IMAGE: NormalizedCrop = {
  x: 0, y: 0, w: 1, h: 1,
};

// The crop the detector's bounds describe, or the whole image when it found
// nothing. Shared with prepareCropSource, which gets its bounds from the
// same detector through a different native call.
export const subjectCropFromBounds = (
  bounds: NormalizedBounds | null,
  imageWidth: number,
  imageHeight: number,
): NormalizedCrop => ( bounds
  ? subjectBoundsToNormalizedCrop( bounds, imageWidth, imageHeight )
  : { ...WHOLE_IMAGE } );

// The framing a crop starts from: the detected subject, or the whole photo
// when the detector is too unsure of it -- below the confidence at which the
// observation grid stops framing a subject, the "subject" is as likely to be
// background, and cutting the photo to it can hide what is really there. A
// crop no detector made (framed by hand, or no detector) has no confidence
// and is kept. Only for framing a crop: computer vision still gets the box.
export const subjectCropForFraming = (
  crop: NormalizedCrop,
  confidence: number | undefined,
): NormalizedCrop => ( confidence !== undefined && confidence < GRID_SUBJECT_MIN_CONFIDENCE
  ? { ...WHOLE_IMAGE }
  : crop );

// A detected subject only a little larger than an upload's longest side (up
// to 10% over) is framed at exactly that side instead, about the same center:
// the upload would otherwise be scaled down by a few percent, which costs
// sharpness for a margin around the subject the user hardly needs.
const UPLOAD_SNAP_TOLERANCE = 0.1;

export const snapCropToUploadMax = (
  crop: NormalizedCrop,
  imageWidth: number,
  imageHeight: number,
): NormalizedCrop => {
  const side = Math.max( crop.w * imageWidth, crop.h * imageHeight );
  if (
    !( imageWidth > 0 && imageHeight > 0 )
    || side <= UPLOAD_MAX_DIMENSION
    || side > UPLOAD_MAX_DIMENSION * ( 1 + UPLOAD_SNAP_TOLERANCE )
  ) {
    return crop;
  }
  const scale = UPLOAD_MAX_DIMENSION / side;
  const w = crop.w * scale;
  const h = crop.h * scale;
  const cx = crop.x + crop.w / 2;
  const cy = crop.y + crop.h / 2;
  // In bounds when it fits; centered on the image when it still letterboxes,
  // as subjectBoundsToNormalizedCrop places it.
  const x = w <= 1
    ? Math.max( 0, Math.min( 1 - w, cx - w / 2 ) )
    : ( 1 - w ) / 2;
  const y = h <= 1
    ? Math.max( 0, Math.min( 1 - h, cy - h / 2 ) )
    : ( 1 - h ) / 2;
  return {
    x, y, w, h,
  };
};

interface SubjectDetection {
  crop: NormalizedCrop;
  // How sure the detector is of the subject (0 when it found none); undefined
  // when no detector ran, as on Android
  confidence?: number;
}

// Runs at once. Only for work already waiting its turn in
// queueSubjectDetection, which would otherwise take a second turn.
export const detectSubjectWithConfidenceNow = async (
  imageUri: string,
  imageWidth: number,
  imageHeight: number,
): Promise<SubjectDetection> => {
  const imageCropper = ( NativeModules as { ImageCropper?: ImageCropperModule } ).ImageCropper;
  if ( !imageCropper?.detectSubjectBounds ) {
    // No detector (as on Android) means no subject, so the whole photo too
    return { crop: { ...WHOLE_IMAGE } };
  }

  try {
    const bounds = await imageCropper.detectSubjectBounds( stripFilePrefix( imageUri ) );
    logSubjectDetectionTiming( bounds );
    return {
      crop: subjectCropFromBounds( bounds, imageWidth, imageHeight ),
      confidence: bounds?.confidence ?? 0,
    };
  } catch ( error ) {
    logger.warn( "Subject detection failed, showing the whole image", error );
    return { crop: { ...WHOLE_IMAGE }, confidence: 0 };
  }
};

// Whatever shows a photo's original has it in the image cache, or is downloading
// it, so the detector reads it from there: shrunk to the size of iNaturalist's
// "large" copy, it finds subjects as well as in that copy (IoU with people's
// own crops 0.691 against 0.688, on 1,500 photos the detector never trained on).
const ORIGINAL_PHOTO = /^https?:\/\/.*\/original\.\w+(\?.*)?$/i;

// Runs at once, as detectSubjectWithConfidenceNow does. Null when the photo has
// to be downloaded for the detector instead: a smaller copy is shown, or this
// couldn't read it.
export const detectSubjectInCachedOriginalNow = async (
  uri: string,
): Promise<( SubjectDetection & { imageWidth: number; imageHeight: number } ) | null> => {
  const imageCropper = ( NativeModules as { ImageCropper?: ImageCropperModule } ).ImageCropper;
  if ( !imageCropper?.detectSubjectInPhoto || !ORIGINAL_PHOTO.test( uri ) ) return null;
  try {
    const {
      imageWidth, imageHeight, bounds,
    } = await imageCropper.detectSubjectInPhoto( uri );
    logSubjectDetectionTiming( bounds );
    return {
      crop: subjectCropFromBounds( bounds, imageWidth, imageHeight ),
      confidence: bounds?.confidence ?? 0,
      imageWidth,
      imageHeight,
    };
  } catch {
    return null;
  }
};

const detectSubjectInImage = (
  imageUri: string,
  imageWidth: number,
  imageHeight: number,
): Promise<NormalizedCrop> => queueSubjectDetection(
  async ( ) => (
    await detectSubjectWithConfidenceNow( imageUri, imageWidth, imageHeight )
  ).crop,
);

export default detectSubjectInImage;
