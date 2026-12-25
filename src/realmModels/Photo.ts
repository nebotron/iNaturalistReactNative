import {
  copyAssetsFileIOS, copyFile, mkdir, stat,
} from "@dr.pogodin/react-native-fs";
import { Realm } from "@realm/react";
import type { ApiPhoto } from "api/types";
import { photoUploadPath } from "appConstants/paths";
import { NativeModules, Platform } from "react-native";
import type { RealmPhoto } from "realmModels/types";
import { isCanonRawUri } from "sharedHelpers/cr3Metadata";
import type { GroupedPhotoCropMetadata } from "sharedHelpers/cropPhotoMetadata";
import {
  cropOriginalPathFromUri,
  cropOriginalUriFromPath,
  normalizedCropToStorage,
  preserveCropOriginalPath,
  savedNormalizedCrop,
} from "sharedHelpers/cropPhotoMetadata";
import { copyFocusDistance } from "sharedHelpers/focusDistance";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import { log } from "sharedHelpers/logger";
import { isWithinUploadSize, resizeNativelyForUpload } from "sharedHelpers/nativeUploadResize";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import resizeImage from "sharedHelpers/resizeImage";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import { getTunable } from "sharedHelpers/tunableParams";
import { unlink } from "sharedHelpers/util";
import * as uuid from "uuid";

const logger = log.extend( "Photo" );

// The largest dimension we allow for uploaded photos. Kept well under the
// API's payload limit so POST /v2/photos doesn't reject uploads with HTTP 413.
const UPLOAD_MAX_DIMENSION = getTunable( "uploadMaxDimension" );

// One line per outcome per session: whether iOS can decode this camera's raws
// decides what every imported photo is made of, and it does not change from
// one photo to the next.
const reportedRawDecodes = new Set<string>( );
const reportRawDecode = ( outcome: string ) => {
  const kind = outcome.split( ":" )[0].split( " " )[0];
  if ( reportedRawDecodes.has( kind ) ) return;
  reportedRawDecodes.add( kind );
  logger.info( `raw decode ${outcome}` );
};

// Photos whose upload file is larger than this get re-resized before upload.
// Normal resized uploads are a couple of MB; anything much larger is a
// full-resolution original left behind by an older code path and will 413.
const UPLOAD_MAX_BYTES = getTunable( "uploadMaxMb" ) * 1024 * 1024;

// All it takes to choose which copy of a photo to show
// (API photos have only the url)
type DisplayablePhoto = Partial<Pick<
  RealmPhoto,
  "_synced_at" | "_updated_at" | "localFilePath" | "url"
>>;

class Photo extends Realm.Object {
  static mapApiToRealm( photo: ApiPhoto, _realm = null ) {
    const localPhoto = {
      ...photo,
      _synced_at: new Date( ),
    };
    localPhoto.licenseCode = localPhoto.licenseCode || photo?.license_code;
    return localPhoto;
  }

  // A camera raw decoded through Core Image rather than resized through
  // ImageIO. ImageIO cannot demosaic a CR3 — it hands back the JPEG preview the
  // camera embedded, already rendered and already corrected by the camera — so
  // an import that went that way never saw the sensor data at all. Returns null
  // when this build of iOS has no decoder for the file, and the caller falls
  // back to the resizer.
  static async decodeRawForUpload( pathOrUri: string ): Promise<string | null> {
    const imageCropper = ( NativeModules as {
      ImageCropper?: {
        decodeRawToJpeg: (
          inputPath: string,
          maxPixel: number,
          outputPath: string,
        ) => Promise<{ decoded: boolean; outputPath?: string; reason?: string;
          width?: number; height?: number; ms?: number; }>;
      };
    } ).ImageCropper;
    if ( Platform.OS !== "ios" || !imageCropper?.decodeRawToJpeg ) return null;

    const path = stripFilePrefix( pathOrUri );
    const name = path.split( "/" ).pop( ) ?? "photo";
    const outPath = `${photoUploadPath}/${name.replace( /\.[^.]+$/, "" )}.jpg`;
    try {
      const result = await imageCropper.decodeRawToJpeg(
        path,
        UPLOAD_MAX_DIMENSION,
        outPath,
      );
      if ( result?.decoded && result.outputPath ) {
        reportRawDecode( `decoded ${result.width}x${result.height} in ${result.ms}ms` );
        return `file://${result.outputPath}`;
      }
      reportRawDecode( `unavailable: ${result?.reason ?? "unknown"}` );
    } catch ( error ) {
      reportRawDecode( `failed: ${error}` );
    }
    return null;
  }

  static async resizeImageForUpload( pathOrUri: string ): Promise<string> {
    // Cap the largest dimension so uploads stay well under the API's payload
    // limit. Uploading full-resolution originals made /v2/photos reject the
    // request with HTTP 413 (Payload Too Large), failing the whole upload.
    // The resizer keeps EXIF metadata (keepMeta) and only scales down.
    const width = UPLOAD_MAX_DIMENSION;
    await mkdir( photoUploadPath );

    // iOS PHAsset: resize on copy. We don't have a real local file path that
    // the image resizer can use, so resize via react-native-fs instead.
    if ( Platform.OS === "ios" && pathOrUri.match( /^ph:/ ) ) {
      const iosLocalIdentifierMatches = pathOrUri.match( /^ph:\/\/([^/]+)/ );
      const outFilename = iosLocalIdentifierMatches
        ? `${iosLocalIdentifierMatches[1]}.jpeg`
        : pathOrUri.split( "/" ).slice( -1 ).pop( );
      const outPath = `${photoUploadPath}/${outFilename}`;
      return copyAssetsFileIOS( pathOrUri, outPath, width, width );
    }

    // The resizers write a JPEG, which keeps one still frame of an animation
    if ( isAnimatedImageUri( pathOrUri ) ) {
      const source = stripFilePrefix( pathOrUri );
      const { size } = await stat( source );
      // One too large to upload is still resized to a JPEG below
      if ( Number( size ) <= UPLOAD_MAX_BYTES || await isWithinUploadSize( pathOrUri ) ) {
        const outPath = `${photoUploadPath}/${uuid.v4( )}.gif`;
        await copyFile( source, outPath );
        return `file://${outPath}`;
      }
    }

    // A raw goes through Core Image first: the resizer below would only ever
    // see the camera's embedded preview.
    if ( isCanonRawUri( pathOrUri ) ) {
      const decoded = await Photo.decodeRawForUpload( pathOrUri );
      if ( decoded ) {
        await copyFocusDistance( pathOrUri, decoded );
        return decoded;
      }
    }

    // The resizer needs a file:// URI for bare paths on both platforms.
    // iOS: it rejects them outright (https://github.com/bamlab/react-native-image-resizer/issues/328).
    // Android: some android cameras capture photos in landscape orientation and then
    // add an EXIF tag that indicates it should be rotated to portrait for display
    // the native code uses ContentResolver, which can't open a path with no scheme and thus skips
    // rotation and strips the tag, so rotated gallery imports come out sideways
    let uriForResize = pathOrUri;
    if ( uriForResize.match( /^\// ) ) {
      uriForResize = `file://${uriForResize}`;
    }

    const resized = await resizeNativelyForUpload( uriForResize )
      ?? await resizeImage( uriForResize, {
        width,
        outputPath: photoUploadPath,
        imageOptions: {
          mode: "contain",
          onlyScaleDown: true,
        },
      } );
    await copyFocusDistance( uriForResize, resized );
    return resized;
  }

  // Guarantee the on-disk upload file is small enough to accept before we send
  // it. resizeImageForUpload downsizes photos when they're created, but photos
  // captured by an older code path (which copied full-resolution originals
  // verbatim) still have oversized files on disk and 413 on every upload
  // attempt. Re-resize those down to the normal upload dimension. Returns the
  // (possibly new) file:// uri to upload, or null when there's no local file.
  static async ensureUploadableLocalFile(
    localFilePath?: string,
  ): Promise<string | null> {
    const uri = Photo.getLocalPhotoUri( localFilePath );
    if ( !uri ) return null;

    let size = NaN;
    try {
      size = Number( ( await stat( stripFilePrefix( uri ) ) ).size );
    } catch {
      // If we can't stat it, leave it alone and let the upload proceed.
      return uri;
    }
    // Only re-resize when we know the file is genuinely too big.
    if ( !Number.isFinite( size ) || size <= UPLOAD_MAX_BYTES ) return uri;
    // A detailed photo at the upload size can pass the byte limit on its own;
    // resizing it would only re-encode it, losing quality without shrinking it.
    if ( await isWithinUploadSize( uri ) ) return uri;

    // Debug, not info: an oversized original being resized before upload is the
    // normal path for this camera, not an event — it was 105 remote log writes
    // in five days that never once explained anything.
    logger.debug(
      `Re-resizing oversized upload photo (${size} bytes) before upload`,
    );
    return resizeImage( uri, {
      width: UPLOAD_MAX_DIMENSION,
      outputPath: photoUploadPath,
      imageOptions: {
        mode: "contain",
        onlyScaleDown: true,
      },
    } );
  }

  // cropMetadata carries a crop framed before the photo became an observation
  // photo (i.e. in the Group Photos grid or its bulk cropper). Without it the
  // observation photo would keep the cropped pixels but forget the crop box, so
  // reopening the crop editor would treat the cropped file as the original.
  static async new( uri: string, cropMetadata?: GroupedPhotoCropMetadata ) {
    const localFilePath = await Photo.resizeImageForUpload( uri );
    // A pre-cropped photo has lost Canon's MakerNote; its original still has it.
    if ( cropMetadata?.cropOriginalUri ) {
      await copyFocusDistance( cropMetadata.cropOriginalUri, localFilePath );
    }
    const cropOriginalLocalFilePath = cropOriginalPathFromUri( cropMetadata?.cropOriginalUri );
    return {
      _created_at: new Date( ),
      _updated_at: new Date( ),
      localFilePath,
      ...( cropOriginalLocalFilePath
        ? { cropOriginalLocalFilePath }
        : {} ),
      ...( cropMetadata?.crop
        ? normalizedCropToStorage( cropMetadata.crop )
        : {} ),
      ...( cropMetadata?.brightness && cropMetadata.brightness !== 1
        ? { cropBrightness: cropMetadata.brightness }
        : {} ),
    };
  }

  // this is necessary because photos cannot be found reliably via the file:/// name.
  // without this, local photos will not show up when the app updates
  static getLocalPhotoUri( localPathOrUri?: string ) {
    const pieces = localPathOrUri?.split( "photoUploads/" );
    if ( !pieces || pieces.length <= 1 ) return null;
    return `file://${photoUploadPath}/${pieces[1]}`;
  }

  static hasLocalEdits( photo?: DisplayablePhoto | null ) {
    if ( !photo?.localFilePath || !photo._updated_at ) {
      return false;
    }

    return !photo._synced_at || photo._synced_at <= photo._updated_at;
  }

  // Whether an observation photo's image was uploaded after another copy of the
  // same observation photo was made. Uploading an edit gives the photo a new,
  // higher id. When each copy was fetched doesn't tell: a response cached
  // before the edit can be read after it.
  static isLaterUpload(
    photo?: { id?: number | null } | null,
    other?: { id?: number | null } | null,
  ) {
    return photo?.id != null && other?.id != null && photo.id > other.id;
  }

  static preferredLocalPhotoUri( photo?: DisplayablePhoto | null ) {
    const localUri = Photo.getLocalPhotoUri( photo?.localFilePath );
    if ( Photo.hasLocalEdits( photo ) && localUri ) {
      return localUri;
    }

    return null;
  }

  static displayLargePhoto( url?: string ) {
    return url?.replace( "square", "large" );
  }

  static displayMediumPhoto( url?: string ) {
    return url?.replace( "square", "medium" );
  }

  static displaySmallPhoto( url?: string ) {
    return url?.replace( "square", "small" );
  }

  static displayOriginalPhoto( url?: string ) {
    return url?.replace( "square", "original" );
  }

  // Once a photo is synced every screen shows its remote URL instead of the
  // local file, and those URLs have never been fetched, so the newest
  // observations would all download bytes the device already has. Store the
  // uploaded file in the image cache under the sizes the app's photo-heavy
  // screens load: original (Identify and the media viewer), large
  // (observation details), medium (the Me tab's grids) and small (observation
  // lists). The file is the
  // upload itself, so it is the same picture the server serves. Must finish
  // before the photo is marked synced, or a screen can request the remote URL
  // first. iOS only; a no-op elsewhere.
  static async seedImageCache( remoteUrl?: string, localFilePath?: string | null ) {
    const seedCache = NativeModules.FasterImageViewManager?.seedCache;
    const localUri = Photo.getLocalPhotoUri( localFilePath ?? undefined );
    if ( !seedCache || !remoteUrl || !localUri ) return;
    const sources = [
      Photo.displayOriginalPhoto( remoteUrl ),
      Photo.displayLargePhoto( remoteUrl ),
      Photo.displayMediumPhoto( remoteUrl ),
      Photo.displaySmallPhoto( remoteUrl ),
    ];
    try {
      await seedCache( sources, stripFilePrefix( localUri ) );
    } catch ( error ) {
      logger.debug( `Failed to seed image cache: ${error}` );
    }
  }

  static displayLocalOrRemoteOriginalPhoto( photo: RealmPhoto ) {
    return (
      Photo.preferredLocalPhotoUri( photo )
      || Photo.displayOriginalPhoto( photo?.url )
      || Photo.getLocalPhotoUri( photo?.localFilePath )
    );
  }

  static displayLocalOrRemoteLargePhoto( photo?: DisplayablePhoto | null ) {
    return (
      Photo.preferredLocalPhotoUri( photo )
      || Photo.displayLargePhoto( photo?.url )
      || Photo.getLocalPhotoUri( photo?.localFilePath )
    );
  }

  // Grid items pass Realm photos, API photos (Explore), or null/undefined for no photo
  static displayLocalOrRemoteMediumPhoto(
    photo: DisplayablePhoto | null | undefined,
  ) {
    return (
      Photo.preferredLocalPhotoUri( photo )
      || Photo.displayMediumPhoto( photo?.url )
      || Photo.getLocalPhotoUri( photo?.localFilePath )
    );
  }

  static displayLocalOrRemoteSmallPhoto( photo?: DisplayablePhoto | null ) {
    return (
      Photo.preferredLocalPhotoUri( photo )
      || Photo.displaySmallPhoto( photo?.url )
      || Photo.getLocalPhotoUri( photo?.localFilePath )
    );
  }

  static displayLocalOrRemoteSquarePhoto( photo?: DisplayablePhoto | null ) {
    return (
      Photo.preferredLocalPhotoUri( photo )
      || photo?.url
      || Photo.getLocalPhotoUri( photo?.localFilePath )
    );
  }

  static displayCropSourcePhoto( photo: RealmPhoto ) {
    return (
      Photo.getLocalPhotoUri( photo?.localFilePath )
      || Photo.displayOriginalPhoto( photo?.url )
    );
  }

  static displayCropEditorSourcePhoto( photo: RealmPhoto ) {
    return (
      cropOriginalUriFromPath( photo?.cropOriginalLocalFilePath )
      || Photo.displayCropSourcePhoto( photo )
    );
  }

  static savedNormalizedCrop( photo?: RealmPhoto ): NormalizedCrop | null {
    return savedNormalizedCrop( photo ?? {} );
  }

  static async preserveCropOriginal(
    sourceUri: string,
    photo?: RealmPhoto,
  ): Promise<string> {
    return preserveCropOriginalPath(
      sourceUri,
      photo?.cropOriginalLocalFilePath,
    );
  }

  static cropMetadataFromNormalizedCrop( crop: NormalizedCrop ) {
    return normalizedCropToStorage( crop );
  }

  static async deletePhotoFromDeviceStorage( path: string ) {
    const localPhoto = Photo.getLocalPhotoUri( path );
    // localPhoto is null for rotatedOriginalPhotos paths; fall back to the
    // original path so those files are also cleaned up
    await unlink( localPhoto || path );
  }

  static schema = {
    name: "Photo",
    embedded: true,
    properties: {
      // datetime the photo was created on the device
      _created_at: "date?",
      // datetime the photo was last synced with the server
      _synced_at: "date?",
      // datetime the photo was updated on the device (i.e. edited locally)
      _updated_at: "date?",
      id: "int?",
      attribution: "string?",
      license_code: { type: "string", mapTo: "licenseCode", optional: true },
      url: "string?",
      localFilePath: "string?",
      cropOriginalLocalFilePath: "string?",
      cropX: "double?",
      cropY: "double?",
      cropW: "double?",
      cropH: "double?",
      // Exposure gain baked into the cropped file (1 or unset = unchanged).
      // The crop original keeps the unadjusted pixels.
      cropBrightness: "double?",
      hidden: "bool?",
    },
  };

  // An unpleasant hack around another unpleasant hack, i.e. when we "need" to
  // convert Realm objects to JSON and we apparently lose attributions
  // defined with mapTo
  toJSON( ) {
    const json = super.toJSON( );
    return {
      ...json,
      licenseCode: json.license_code,
    };
  }
}

export default Photo;
