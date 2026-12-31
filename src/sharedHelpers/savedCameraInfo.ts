import type { PhotoCameraInfo } from "sharedHelpers/photoCameraInfo";

// An observation photo's cameraInfo as saved: PhotoCameraInfo as JSON, but with
// metadata's [name, value] pairs as `tags`, an object by the codes below. The
// names alone were 5.6 of the 12 MB saved with 8,225 photos (Dec 31). Photos
// saved before have `metadata` as it was, until shortenSavedCameraInfo gets to
// them, and so may a backup in iCloud, so everything here reads both. The
// settings shown (camera, iso, ...) are the same in either, so JSON.parse will do
// for those.

// Every tag seen on those photos, most common first. Codes are in saved data:
// never change or reuse one, only add. A tag without one keeps its name, which no
// code can be mistaken for: names are longer and start with a capital.
const TAG_BY_CODE: Record<string, string> = {
  a: "DateTime",
  b: "DateTimeDigitized",
  c: "DateTimeOriginal",
  d: "ProfileName",
  e: "LensSpecification",
  f: "ExifVersion",
  g: "PixelXDimension",
  h: "PixelYDimension",
  i: "PixelHeight",
  j: "PixelWidth",
  k: "ColorModel",
  l: "ColorSpace",
  m: "ExposureBiasValue",
  n: "Depth",
  o: "Flash",
  p: "ExposureProgram",
  q: "MeteringMode",
  r: "Orientation",
  s: "WhiteBalance",
  t: "DPIHeight",
  u: "DPIWidth",
  v: "XResolution",
  w: "YResolution",
  x: "ResolutionUnit",
  y: "GPSAltitudeRef",
  z: "ApertureValue",
  A: "ShutterSpeedValue",
  B: "SubsecTimeDigitized",
  C: "SubsecTimeOriginal",
  D: "ExposureMode",
  E: "CustomRendered",
  F: "ComponentsConfiguration",
  G: "FlashPixVersion",
  H: "SceneCaptureType",
  I: "GPSGPSVersion",
  J: "LensSerialNumber",
  K: "SensitivityType",
  L: "BodySerialNumber",
  M: "FocalPlaneYResolution",
  N: "FocalPlaneXResolution",
  O: "RecommendedExposureIndex",
  P: "SubsecTime",
  Q: "FocalPlaneResolutionUnit",
  R: "OffsetTime",
  S: "OffsetTimeDigitized",
  T: "OffsetTimeOriginal",
  U: "MaxApertureValue",
  V: "PrimaryImage",
  W: "TileWidth",
  X: "TileLength",
  Y: "Headroom",
  Z: "ISOSpeed",
  aa: "BitsPerPixel",
  ab: "Height",
  ac: "Width",
  ad: "Compression",
  ae: "GPSLongitude",
  af: "GPSLatitude",
  ag: "GPSLatitudeRef",
  ah: "GPSLongitudeRef",
  ai: "GPSDateStamp",
  aj: "GPSTimeStamp",
  ak: "GPSAltitude",
  al: "GPSMapDatum",
  am: "GPSStatus",
  an: "Software",
  ao: "LensMake",
  ap: "SensingMethod",
  aq: "DigitalZoomRatio",
  ar: "HostComputer",
  as: "BrightnessValue",
  at: "SceneType",
  au: "SubjectArea",
  av: "GPSHPositioningError",
  aw: "GPSImgDirection",
  ax: "GPSDestBearing",
  ay: "GPSDestBearingRef",
  az: "GPSImgDirectionRef",
  ba: "CompositeImage",
  bb: "GPSSpeed",
  bc: "GPSSpeedRef",
  bd: "StandardOutputSensitivity",
  be: "Contrast",
  bf: "FileSource",
  bg: "GPSMeasureMode",
  bh: "LightSource",
  bi: "Saturation",
  bj: "Sharpness",
  bk: "PhotometricInterpretation",
  bl: "AverageLightLevelNits",
};
const CODE_BY_TAG = Object.fromEntries(
  Object.entries( TAG_BY_CODE ).map( ( [code, tag] ) => [tag, code] ),
);

type SavedCameraInfo = Omit<PhotoCameraInfo, "metadata"> & { tags?: Record<string, string> };

export const stringifyCameraInfo = ( { metadata, ...shown }: PhotoCameraInfo ): string => {
  const saved: SavedCameraInfo = shown;
  if ( metadata ) {
    saved.tags = Object.fromEntries(
      metadata.map( ( [tag, value] ) => [CODE_BY_TAG[tag] ?? tag, value] ),
    );
  }
  return JSON.stringify( saved );
};

// Throws if it isn't JSON, like JSON.parse
export const parseCameraInfo = ( json: string ): PhotoCameraInfo => {
  const { tags, ...info }: SavedCameraInfo & PhotoCameraInfo = JSON.parse( json );
  return tags
    ? {
      ...info,
      metadata: Object.entries( tags ).map(
        ( [code, value] ): [string, string] => [TAG_BY_CODE[code] ?? code, value],
      ),
    }
    : info;
};

// One saved in the old form in the new one. Unchanged if it's already in it, isn't
// JSON, or anything would be lost.
export const shortenCameraInfo = ( json: string ): string => {
  try {
    const info = parseCameraInfo( json );
    const shortened = stringifyCameraInfo( info );
    const { metadata, ...shown } = info;
    const { metadata: readBack, ...shownBack } = parseCameraInfo( shortened );
    return JSON.stringify( [shown, metadata] ) === JSON.stringify( [shownBack, readBack] )
      ? shortened
      : json;
  } catch {
    return json;
  }
};

// One tag out of a photo's saved cameraInfo. Read with a regex because every tag of
// the photo is in there, and lists look this up for thousands of photos.
export const savedTag = ( cameraInfo: string, tag: string ): string | undefined => {
  const match = cameraInfo.match(
    new RegExp( `[{,]"${CODE_BY_TAG[tag] ?? tag}":"([^"]*)"|\\["${tag}","([^"]*)"\\]` ),
  );
  return match?.[1] ?? match?.[2];
};
