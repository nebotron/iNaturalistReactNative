import { AppState } from "react-native";
import type Realm from "realm";
import type { RealmObservation } from "realmModels/types";
import { log } from "sharedHelpers/logger";
import type { PhotoCameraInfo } from "sharedHelpers/photoCameraInfo";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";

// How a photo's camera info is saved in Realm: as JSON, with every tag's name
// replaced by one character. The names of ~35 tags a photo were most of the
// largest field in the database (10 MB for ~10,000 observations).
//
//   {"camera":"Canon EOS R7",…,"metadata":[["ApertureValue","5.6"],["Flash","16"]]}
//   {"camera":"Canon EOS R7",…,"tags":"A5.6~V16"}
//
// The other fields are the same in both, so anything needing only those can
// parse either as JSON.

const logger = log.extend( "storedCameraInfo" );

// The tags ImageIO gives (Exify.mm), each saved as the character at its
// position in CODES. Saved photos depend on the order: only ever add to the end.
const TAGS = (
  "ApertureValue Artist BodySerialNumber BrightnessValue CameraOwnerName ColorModel "
  + "ColorSpace ComponentsConfiguration CompositeImage Contrast Copyright CustomRendered "
  + "DPIHeight DPIWidth DateTime DateTimeDigitized DateTimeOriginal Depth DigitalZoomRatio "
  + "ExifVersion ExposureBiasValue ExposureIndex ExposureMode ExposureProgram FileSource "
  + "Flash FlashPixVersion FocalPlaneResolutionUnit FocalPlaneXResolution "
  + "FocalPlaneYResolution GPSAltitude GPSAltitudeRef GPSDOP GPSDateStamp GPSDestBearing "
  + "GPSDestBearingRef GPSHPositioningError GPSImgDirection GPSImgDirectionRef GPSLatitude "
  + "GPSLatitudeRef GPSLongitude GPSLongitudeRef GPSMeasureMode GPSSatellites GPSSpeed "
  + "GPSSpeedRef GPSTimeStamp GPSVersion GainControl HasAlpha HostComputer ImageDescription "
  + "ImageUniqueID LensMake LensSerialNumber LensSpecification LightSource MaxApertureValue "
  + "MeteringMode OffsetTime OffsetTimeDigitized OffsetTimeOriginal Orientation PixelHeight "
  + "PixelWidth PixelXDimension PixelYDimension PrimaryImage ProfileName "
  + "RecommendedExposureIndex ResolutionUnit Saturation SceneCaptureType SceneType "
  + "SensingMethod SensitivityType Sharpness ShutterSpeedValue Software SubjectArea "
  + "SubsecTime SubsecTimeDigitized SubsecTimeOriginal UserComment WhiteBalance XResolution "
  + "YResolution"
).split( " " );
const CODES = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  + "!#$%&'()*+,-./;<>?@[]^_`{|}";
// Starts a tag that has no code, saved as :Name=value
const NAMED = ":";
const SEPARATOR = "~";
// In camera info saved before it was packed, or that couldn't be
const UNPACKED = "\"metadata\":[";

const codeOf = new Map( TAGS.map( ( tag, index ) => [tag, CODES[index]] ) );
const tagOf = new Map( TAGS.map( ( tag, index ) => [CODES[index], tag] ) );

export const parseCameraInfo = ( stored: string ): PhotoCameraInfo => {
  const { tags, ...info } = JSON.parse( stored ) as PhotoCameraInfo & { tags?: string };
  if ( tags === undefined ) return info;
  return {
    ...info,
    metadata: tags.split( SEPARATOR ).map( ( entry ): [string, string] => {
      if ( entry[0] !== NAMED ) return [tagOf.get( entry[0] ) ?? entry[0], entry.slice( 1 )];
      const end = entry.indexOf( "=" );
      return [entry.slice( 1, end ), entry.slice( end + 1 )];
    } ),
  };
};

export const stringifyCameraInfo = ( info: PhotoCameraInfo ): string => {
  const { metadata, ...rest } = info;
  const unpacked = JSON.stringify( info );
  if ( !metadata ) return unpacked;
  const packed = JSON.stringify( {
    ...rest,
    tags: metadata
      .map( ( [tag, value] ) => `${codeOf.get( tag ) ?? `${NAMED}${tag}=`}${value}` )
      .join( SEPARATOR ),
  } );
  // A value with the separator in it, say, is saved as it was
  return JSON.stringify( parseCameraInfo( packed ) ) === unpacked
    ? packed
    : unpacked;
};

// One tag's value, without parsing: lists look this up for thousands of photos
export const savedTag = ( stored: string, tag: string ): string | undefined => {
  const start = stored.indexOf( "\"tags\":\"" );
  if ( start < 0 ) return stored.match( new RegExp( `\\["${tag}","([^"]*)"\\]` ) )?.[1];
  const entry = `${SEPARATOR}${codeOf.get( tag ) ?? `${NAMED}${tag}=`}`;
  const tags = `${SEPARATOR}${stored.slice( start + "\"tags\":\"".length )}`;
  const from = tags.indexOf( entry );
  return from < 0
    ? undefined
    : tags.slice( from + entry.length ).match( /^[^~"]*/ )?.[0];
};

// Observations a transaction rewrites, so iOS can suspend the app between two
const BATCH_SIZE = 200;
let isPacking = false;

type LiveObservation = RealmObservation & Realm.Object<RealmObservation>;

const packObservations = ( observations: LiveObservation[] ) => {
  const packed = { photos: 0, charsBefore: 0, charsAfter: 0 };
  observations.filter( observation => observation.isValid( ) ).forEach( observation => {
    observation.observationPhotos?.forEach( obsPhoto => {
      const before = obsPhoto.cameraInfo ?? "";
      const after = before.includes( UNPACKED )
        ? stringifyCameraInfo( JSON.parse( before ) )
        : before;
      if ( after.length < before.length ) {
        obsPhoto.cameraInfo = after;
        packed.photos += 1;
        packed.charsBefore += before.length;
        packed.charsAfter += after.length;
      }
    } );
  } );
  return packed;
};

// Packs the camera info of photos saved before it was packed, and of ones
// restored from an older iCloud backup. In the background: if the app is opened
// first, it goes on the next time the app is left.
export const packStoredCameraInfo = async ( realm: Realm ): Promise<void> => {
  if ( isPacking || realm.isClosed ) return;
  isPacking = true;
  const batches: ReturnType<typeof packObservations>[] = [];
  try {
    const observations = [...realm.objects<RealmObservation>( "Observation" )
      .filtered( "ANY observationPhotos.cameraInfo CONTAINS $0", UNPACKED )];
    for ( let i = 0; i < observations.length; i += BATCH_SIZE ) {
      if ( realm.isClosed || AppState.currentState === "active" ) break;
      const batch = observations.slice( i, i + BATCH_SIZE );
      safeRealmWrite( realm, ( ) => {
        batches.push( packObservations( batch ) );
      }, "packing camera info" );
      // eslint-disable-next-line no-await-in-loop
      await new Promise<void>( resolve => { setTimeout( resolve, 0 ); } );
    }
  } catch ( error ) {
    logger.error( "packStoredCameraInfo failed", error );
  } finally {
    isPacking = false;
  }
  const total = ( key: keyof typeof batches[number] ) => batches
    .reduce( ( sum, batch ) => sum + batch[key], 0 );
  if ( total( "photos" ) > 0 ) {
    logger.info( `camera_info_packed photos=${total( "photos" )} `
      + `chars=${total( "charsBefore" )} now=${total( "charsAfter" )}` );
  }
};
