import {
  CachesDirectoryPath, exists, readDir, TemporaryDirectoryPath,
} from "@dr.pogodin/react-native-fs";
import { MEDIA_CACHE_TTL_MS } from "appConstants/limits";
import {
  brightnessAdjustedPath,
  computerVisionPath,
  cropSourcesPath,
  deviceThumbnailsPath,
  photoLibraryPhotosPath,
  photoUploadPath,
  remoteImageCachePath,
  rollbackPhotosPath,
  rotatedOriginalPhotosPath,
  soundUploadPath,
  videoLibraryPath,
} from "appConstants/paths";
import type Realm from "realm";
import { UNSYNCED_FILTER } from "realmModels/Observation";
import { CROP_SOURCE_TTL_MS } from "sharedHelpers/ensureLocalImageForCrop";
import {
  areImportedOriginalsHeld, importedOriginalsInUse, visitUnsavedStrings,
} from "sharedHelpers/importedOriginals";
import { log } from "sharedHelpers/logger";
import { persistedPreloadFileNames } from "sharedHelpers/persistedPreloads";
import removeAllFilesFromDirectory from "sharedHelpers/removeAllFilesFromDirectory";
import removeSyncedFilesFromDirectory from "sharedHelpers/removeSyncedFilesFromDirectory";
import { getTunable } from "sharedHelpers/tunableParams";
import { unlink } from "sharedHelpers/util";
import { clearVideoStabilizerFiles } from "sharedHelpers/videoStabilizerNative";
import { UPLOAD_IN_PROGRESS } from "stores/createUploadObservationsSlice";
import useStore from "stores/useStore";
import useVideoStabilizer from "stores/videoStabilizer";

const logger = log.extend( "clearCaches" );

const REMOTE_IMAGE_CACHE_MAX_BYTES = getTunable( "remoteImageCacheMb" ) * 1024 * 1024;
// Full-size exports of USB raws are ~50MB each, so the TTL alone let this reach
// 5.8GB on device while crops failed for want of disk space.
const CROP_SOURCES_MAX_BYTES = 1024 * 1024 * 1024;
// Anything still in tmp after an hour belongs to work that died with an earlier
// run (e.g. a USB raw copied for a Photos save that never completed).
const TEMP_FILE_TTL_MS = 60 * 60 * 1000;

// TODO replace when Realm classes are properly typed
interface RealmObservation {
  observationPhotos: {
    photo: {
      localFilePath: string;
      cropOriginalLocalFilePath?: string;
    };
  }[];
  observationSounds: {
    sound: {
      file_url: string;
    };
  }[];
}

const clearRotatedOriginalPhotosDirectory = async ( ) => {
  await removeAllFilesFromDirectory( rotatedOriginalPhotosPath );
};

// Photos for in-progress Group Photos work are persisted in the Zustand store
// so grouping survives an app kill, but the underlying image files live on
// disk: the imported copies in photoLibraryPhotosPath, and anything cropped
// during the import (plus the untouched original preserved for re-cropping) in
// photoUploadPath. Collect the file names still referenced by groupedPhotos so
// we don't delete the images out from under saved progress.
const groupedPhotoFileNamesToKeep = ( ): string[] => {
  // The store types groupedPhotos loosely; at runtime each photo is
  // { image: { uri, cropOriginalUri } }, so read it through that shape.
  const groupedPhotos = useStore.getState( ).groupedPhotos as unknown as {
    photos?: { image?: { uri?: string; cropOriginalUri?: string } }[];
  }[];
  const fileNames: string[] = [];
  groupedPhotos?.forEach( group => {
    group?.photos?.forEach( photo => {
      [photo?.image?.uri, photo?.image?.cropOriginalUri].forEach( uri => {
        const fileName = uri?.split( "/" ).pop( );
        if ( fileName ) { fileNames.push( fileName ); }
      } );
    } );
  } );
  return fileNames;
};

const clearUngroupedFiles = async ( dir: string ) => {
  const fileNamesToKeep = new Set( groupedPhotoFileNamesToKeep( ) );
  if ( fileNamesToKeep.size === 0 ) {
    await removeAllFilesFromDirectory( dir );
    return;
  }

  const directoryExists = await exists( dir );
  if ( !directoryExists ) { return; }
  const files = await readDir( dir );
  await Promise.all(
    files
      .filter( file => !fileNamesToKeep.has( file.name ) )
      .map( file => unlink( file.path ) ),
  );
};

// Deletes the imported originals nothing uses any more
const clearGalleryPhotos = async ( realm?: Realm | null ) => {
  // Read once the folder has been listed, so a photo an import adds meanwhile
  // is either in use or not on the list
  let inUse: Set<string> | null = null;
  await removeAllFilesFromDirectory( photoLibraryPhotosPath, name => {
    if ( areImportedOriginalsHeld( ) ) return false;
    inUse ??= importedOriginalsInUse( realm );
    return !inUse.has( `galleryPhotos/${name}` );
  } );
};

// An observation leaves the store as it's being saved, so its photos aren't
// judged unused until its save has had time to reach Realm
const GALLERY_CLEAR_DELAY_MS = 60 * 1000;

// Clears galleryPhotos a minute after an import or an edit is finished or
// discarded. clearNow, for when the app goes to the background, does it at once
// unless one just was. It was only cleared on launch, and held up to 16.7 GB
// (Oct 20) while the app stayed open.
const watchGalleryPhotos = ( realm: Realm ) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = ( ) => clearGalleryPhotos( realm ).catch( error => {
    logger.error( "Could not clear imported photos", error );
  } );
  const schedule = ( ) => {
    if ( timer ) clearTimeout( timer );
    timer = setTimeout( ( ) => {
      timer = null;
      // Still being saved: look again later
      if ( areImportedOriginalsHeld( ) ) {
        schedule( );
        return;
      }
      void clear( );
    }, GALLERY_CLEAR_DELAY_MS );
  };
  const unsubscribe = useStore.subscribe( ( state, previous ) => {
    if (
      ( previous.groupedPhotos.length > 0 && state.groupedPhotos.length === 0 )
      || ( previous.observations.length > 0 && state.observations.length === 0 )
    ) schedule( );
  } );
  return {
    clearNow: async ( ) => { if ( !timer ) await clear( ); },
    stop: ( ) => {
      unsubscribe( );
      if ( timer ) clearTimeout( timer );
    },
  };
};

// GIFs extracted from imported videos; Photo.new copies them into photoUploads.
const clearVideoLibrary = ( ) => clearUngroupedFiles( videoLibraryPath );

const clearComputerVisionPhotos = async ( ) => {
  // Clears resized images used for inatjs.computervision.score_image
  await removeAllFilesFromDirectory( computerVisionPath );
};

// When each upload file was first found unused, by path
const unusedSince = new Map<string, number>( );
const DELETE_UNUSED_AFTER_MS = 60 * 1000;

// The listed files that are in use, or weren't yet found unused a minute ago. A
// file being added is on disk before anything refers to it, and one that was
// copied keeps its old date, so neither its date nor a single look tells it from
// a leftover.
const namesToKeep = ( dir: string, listed: string[], inUse: Set<string> ) => {
  const now = Date.now( );
  return listed.filter( name => {
    const path = `${dir}/${name}`;
    const since = unusedSince.get( path ) ?? now;
    const keep = inUse.has( name ) || now - since < DELETE_UNUSED_AFTER_MS;
    if ( keep && !inUse.has( name ) ) {
      unusedSince.set( path, since );
    } else {
      unusedSince.delete( path );
    }
    return keep;
  } );
};

// The names of the files an unfinished import, an observation being edited or a
// saved one refers to. Screens show a local file for as long as the observation
// has its path, which goes once it's uploaded (releaseUploadedPhotos) or next
// downloaded. An uncropped original is only needed until its observation is
// uploaded.
const uploadFileNamesInUse = ( realm: Realm ) => {
  const inUse = new Set<string>( );
  const add = ( pathOrUri?: string | null ) => {
    const name = pathOrUri?.split( "/" ).pop( );
    if ( name ) inUse.add( name );
  };
  visitUnsavedStrings( add );
  const observations = realm.objects<RealmObservation>( "Observation" );
  observations.filtered( "ANY observationPhotos.photo.localFilePath != nil" )
    .forEach( observation => observation.observationPhotos
      .forEach( obsPhoto => add( obsPhoto.photo?.localFilePath ) ) );
  // Every unsynced observation, not just ones with a new photo: an edited photo
  // that was uploaded before keeps its observation photo's _synced_at
  observations.filtered( UNSYNCED_FILTER )
    .forEach( observation => observation.observationPhotos
      .forEach( obsPhoto => add( obsPhoto.photo?.cropOriginalLocalFilePath ) ) );
  observations.filtered( "ANY observationSounds.sound.file_url CONTAINS 'soundUploads/'" )
    .forEach( observation => observation.observationSounds
      .forEach( obsSound => add( obsSound.sound?.file_url ) ) );
  return inUse;
};

// Deletes the photos and sounds in photoUploads and soundUploads that nothing
// uses any more, on leaving the app. At launch it held up the app for 12 ms, the
// most of any task there (33 launches, Dec 29-Jan 1).
const clearSyncedMediaForUpload = async ( realm: Realm ) => {
  const isBusy = ( ) => realm.isClosed
    || areImportedOriginalsHeld( )
    || useStore.getState( ).uploadStatus === UPLOAD_IN_PROGRESS;
  const clear = ( dir: string ) => removeSyncedFilesFromDirectory(
    dir,
    listed => ( isBusy( )
      ? listed
      : namesToKeep( dir, listed, uploadFileNamesInUse( realm ) ) ),
  );
  if ( isBusy( ) ) return;
  await clear( photoUploadPath );
  await clear( soundUploadPath );
};

const clearRollbackPhotos = async ( ) => {
  await removeAllFilesFromDirectory( rollbackPhotosPath );
};

const clearExpiredFilesByTtl = async (
  dir: string,
  ttlMs = MEDIA_CACHE_TTL_MS,
  shouldClear: ( name: string ) => boolean = ( ) => true,
  includeDirectories = false,
) => {
  const dirExists = await exists( dir );
  if ( !dirExists ) return;
  const files = await readDir( dir );
  const now = Date.now();
  await Promise.all(
    files
      .filter( f => ( f.isFile( ) || ( includeDirectories && f.isDirectory( ) ) )
        && shouldClear( f.name ) )
      .filter( f => now - new Date( f.mtime ).getTime() > ttlMs )
      .map( f => unlink( f.path ) ),
  );
};

// iOS doesn't reliably purge the app's tmp directory, so orphans there grow
// without bound; at tens of MB per USB raw that reached tens of GB. Folders
// count too: libraries and the system write into tmp subfolders, which only
// files being swept left behind forever. UsbStorage clears its own folders.
const clearExpiredTempFiles = ( ) => clearExpiredFilesByTtl(
  TemporaryDirectoryPath,
  TEMP_FILE_TTL_MS,
  name => !name.startsWith( "usbImport-" ),
  true,
);

// Brightness-adjusted images, audio extracted from imported videos, and
// shared audio are regenerated or moved on use.
const clearExpiredMediaCaches = async ( ) => {
  await clearExpiredFilesByTtl( brightnessAdjustedPath );
  await clearExpiredFilesByTtl(
    CachesDirectoryPath,
    MEDIA_CACHE_TTL_MS,
    name => name.startsWith( "video_audio_" ) || name.startsWith( "shared_audio_" ),
  );
};

// Device-photo grid thumbnails (see useDeviceImageThumbnail) are pure display
// cache, safe to drop once stale; they regenerate on demand.
const clearExpiredDeviceThumbnails = ( ) => clearExpiredFilesByTtl( deviceThumbnailsPath );

// Drop the least recently written files until the directory is back under
// maxBytes.
const trimDirectoryToSize = async (
  dir: string,
  maxBytes: number,
  shouldClear: ( name: string ) => boolean = ( ) => true,
) => {
  if ( !( await exists( dir ) ) ) return;
  const files = ( await readDir( dir ) ).filter( f => f.isFile( ) && shouldClear( f.name ) );
  let total = files.reduce( ( sum, f ) => sum + ( Number( f.size ) || 0 ), 0 );
  if ( total <= maxBytes ) return;
  const oldestFirst = files.sort(
    ( a, b ) => new Date( a.mtime ).getTime( ) - new Date( b.mtime ).getTime( ),
  );
  const toDelete = oldestFirst.filter( file => {
    if ( total <= maxBytes * 0.7 ) return false;
    total -= Number( file.size ) || 0;
    return true;
  } );
  await Promise.all( toDelete.map( file => unlink( file.path ) ) );
};

// Files a kept preload still uses are left alone: they are what lets a photo
// prepared before the app restarted skip its prepare (imageCropPreload drops
// the preload, and so frees them, once it is used or goes stale).
const clearExpiredCropSources = async ( ) => {
  const kept = persistedPreloadFileNames( );
  const unused = ( name: string ) => !kept.has( name );
  await clearExpiredFilesByTtl( cropSourcesPath, CROP_SOURCE_TTL_MS, unused );
  await trimDirectoryToSize( cropSourcesPath, CROP_SOURCES_MAX_BYTES, unused );
};

// Nuke is meant to sweep this down to 150MB, but on device it grew from 0.5GB
// to 3.7GB in three days without once shrinking. faster-image builds a new
// pipeline, and so a new DataCache, per image view. This keeps it least
// recently used: our faster-image patch touches a file's modification date
// whenever the DataCache reads it, so the oldest dates are the images not
// shown for longest, not just the ones downloaded first. Playback copies of
// sounds are in the same folder and dated the same way (AudioBirdId.m), so they
// share the limit.
const trimRemoteImageCache = ( ) => trimDirectoryToSize(
  remoteImageCachePath,
  REMOTE_IMAGE_CACHE_MAX_BYTES,
);

// The image cache holds tens of thousands of files, and listing them on every
// switch to another app would cost more than it frees
const IMAGE_CACHE_TRIM_INTERVAL_MS = 60 * 60 * 1000;
let lastImageCacheTrim: number | null = null;

// A session the app was closed in leaves its files behind, a copy of the whole
// video among them: 96 MB on Dec 31, 17 hours after the last one
const clearUnusedVideoStabilizerFiles = async ( ) => {
  const { busy, videoPath } = useVideoStabilizer.getState( );
  if ( !busy && !videoPath ) await clearVideoStabilizerFiles( );
};

// For when the app goes to the background. iOS may suspend it partway, in which
// case the rest is done when the app is next opened. Failures are only logged:
// the next time tries again.
const evictCaches = async ( ) => {
  try {
    await clearExpiredCropSources( );
    await clearUnusedVideoStabilizerFiles( );
    const now = Date.now( );
    if ( lastImageCacheTrim !== null
      && now - lastImageCacheTrim < IMAGE_CACHE_TRIM_INTERVAL_MS ) return;
    lastImageCacheTrim = now;
    await trimRemoteImageCache( );
  } catch ( error ) {
    logger.error( "evictCaches failed", error );
  }
};

export {
  clearComputerVisionPhotos,
  clearExpiredDeviceThumbnails,
  clearExpiredMediaCaches,
  clearExpiredTempFiles,
  clearGalleryPhotos,
  clearRollbackPhotos,
  clearRotatedOriginalPhotosDirectory,
  clearSyncedMediaForUpload,
  clearVideoLibrary,
  evictCaches,
  groupedPhotoFileNamesToKeep,
  trimRemoteImageCache,
  watchGalleryPhotos,
};
