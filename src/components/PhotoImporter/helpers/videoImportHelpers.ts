import { CachesDirectoryPath, mkdir } from "@dr.pogodin/react-native-fs";
import type { PhotoIdentifier } from "@react-native-camera-roll/camera-roll";
import { videoLibraryPath } from "appConstants/paths";
import { NativeModules, Platform } from "react-native";
import { log } from "sharedHelpers/logger";
import withTimeout from "sharedHelpers/withTimeout";
import * as uuid from "uuid";

type PhotoNode = PhotoIdentifier["node"];

// The part of a video its GIF shows, and how many frames a second it plays
export interface VideoClip {
  // Seconds into the video
  start: number;
  end: number;
  fps: number;
}

export const GIF_FRAME_RATES = [2, 5, 10, 15];
// The longest GIF the native side makes (INAT_GIF_MAX_SECONDS in GifClip.h)
export const MAX_GIF_SECONDS = 10;

// The clip a video is imported with
export const defaultVideoClip = ( videoSeconds: number ): VideoClip => ( {
  start: 0,
  end: Math.min( videoSeconds, MAX_GIF_SECONDS ),
  fps: 2,
} );

const logger = log.extend( "videoImportHelpers" );

// iOS CameraRoll returns "video" (not "video/mp4"); Android returns MIME types.
export const isVideoNode = ( node: PhotoNode ): boolean => Boolean(
  node.type?.startsWith( "video" ),
);

interface NativeModulesWithVideo {
  ImageCropper?: {
    extractAudioFromVideo: ( uri: string, dest: string ) => Promise<string>;
    convertVideoToGif: (
      uri: string,
      dest: string,
      options: { start?: number; duration?: number; fps?: number; maxDimension?: number },
    ) => Promise<string>;
    videoDuration?: ( uri: string ) => Promise<number>;
  };
}

const imageCropper = ( ) => ( NativeModules as NativeModulesWithVideo ).ImageCropper;

// Returns the URI to use for the video on each platform.
// On iOS, CameraRoll gives a ph:// URI; on Android a content:// or file:// URI.
export function videoUriFromNode( node: PhotoNode ): string {
  if ( Platform.OS === "android" ) {
    return node.image.filepath ?? node.image.uri;
  }
  return node.image.uri; // ph:// on iOS
}

// The device library asset a video came from, in the same ph:// form the photo
// picker and the imported album use. A GIF is a file the app wrote, so without this
// the video it came from has no device URI attached to it, and removing the GIF
// from Group Photos staged nothing for deletion (see removedGroupPhotoUris.ts).
export function deviceVideoUriFromNode( node: PhotoNode ): string | null {
  if ( Platform.OS === "ios" ) {
    return node.id
      ? `ph://${node.id}`
      : null;
  }
  return node.image.uri ?? null;
}

// Whether a Group Photos photo is a GIF the app made from a library video.
// Removing one drops only the GIF (and its sound) from the import: the video
// it came from stays in the library and in the picker, never staged for
// deletion, since the user removed a derivative, not the video itself.
export const isVideoDerivedPhoto = (
  photo: { image?: { uri?: string }; videoUri?: string },
): boolean => Boolean(
  // A duplicated GIF is stored elsewhere, but still knows its video
  photo.videoUri || photo.image?.uri?.includes( videoLibraryPath ),
);

// Whether a GIF can be made again from the video it came from
export const canEditVideoGif = (
  photo: { pending?: boolean; videoUri?: string },
): boolean => Boolean(
  photo.videoUri && !photo.pending && imageCropper( )?.videoDuration,
);

// PhotoKit is asked for the video with network access allowed, so an asset
// iCloud has offloaded is downloaded first -- and requestAVAssetForVideo has
// no deadline of its own: when that download wedges, the result handler is
// simply never called and the promise never settles. The import cell for the
// video then stays pending for the life of the process, which held up
// everything waiting on the import to finish. Generous enough for a real
// download over a slow connection, and finite.
const VIDEO_EXTRACT_TIMEOUT_MS = 2 * 60 * 1000;

interface ExtractedVideoMedia {
  gifUri: string | null;
  audioUri: string | null;
}

// Extracts a GIF and audio from a video node, returning their local URIs.
// Either may be null if extraction fails (e.g. no audio track).
export async function extractVideoMedia(
  node: PhotoNode,
): Promise<ExtractedVideoMedia> {
  const ImageCropper = imageCropper( );
  if ( !ImageCropper ) {
    throw new Error( "ImageCropper native module unavailable" );
  }

  const id = uuid.v4();
  const videoUri = videoUriFromNode( node );

  await mkdir( videoLibraryPath ).catch( () => undefined );
  const audioCache = `${CachesDirectoryPath}/video_audio_${id}.m4a`;
  const gifDest = `${videoLibraryPath}/${id}.gif`;

  // Audio extraction is optional — videos may have no audio track, so only the
  // GIF failing is worth a line: that is the whole of what the import gets out
  // of a video, and losing it silently drops the cell off the grid.
  const [audioUri, gifUri] = await Promise.all( [
    withTimeout(
      ImageCropper.extractAudioFromVideo( videoUri, audioCache ),
      VIDEO_EXTRACT_TIMEOUT_MS,
      "extractAudioFromVideo",
    ).catch( () => null ),
    withTimeout(
      ImageCropper.convertVideoToGif( videoUri, gifDest, {} ),
      VIDEO_EXTRACT_TIMEOUT_MS,
      "convertVideoToGif",
    ).catch( error => {
      logger.warn( "Could not make a GIF out of an imported video", error );
      return null;
    } ),
  ] );

  return { gifUri, audioUri };
}

// The length of a video in seconds
export const videoDuration = async ( videoUri: string ): Promise<number> => {
  const ImageCropper = imageCropper( );
  if ( !ImageCropper?.videoDuration ) {
    throw new Error( "ImageCropper.videoDuration is unavailable" );
  }
  return withTimeout(
    ImageCropper.videoDuration( videoUri ),
    VIDEO_EXTRACT_TIMEOUT_MS,
    "videoDuration",
  );
};

// Small enough to make quickly each time the clip is changed
const PREVIEW_MAX_DIMENSION = 320;

// Makes a GIF of part of a video, returning the uri of a new file. A preview is
// smaller and goes in the cache, for the caller to delete.
export const makeVideoGif = async (
  videoUri: string,
  clip: VideoClip,
  { preview = false } = {},
): Promise<string> => {
  const ImageCropper = imageCropper( );
  if ( !ImageCropper ) {
    throw new Error( "ImageCropper native module unavailable" );
  }
  const dir = preview
    ? CachesDirectoryPath
    : videoLibraryPath;
  await mkdir( dir ).catch( () => undefined );
  return withTimeout(
    ImageCropper.convertVideoToGif( videoUri, `${dir}/${uuid.v4()}.gif`, {
      start: clip.start,
      duration: clip.end - clip.start,
      fps: clip.fps,
      ...( preview
        ? { maxDimension: PREVIEW_MAX_DIMENSION }
        : {} ),
    } ),
    VIDEO_EXTRACT_TIMEOUT_MS,
    "convertVideoToGif",
  );
};
