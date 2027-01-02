# Media Filesystem Lifecycle

## Overview

Photos and sounds are stored on disk under `DocumentDirectoryPath` (from `@dr.pogodin/react-native-fs`). The app uses **staging directories** for short-lived originals during the observation-create flow, and **canonical upload directories** for resized photos and sounds that persist until upload succeeds and cleanup runs.

Key design points:

- **Photos:** `Photo.resizeImageForUpload()` creates a max-2048px JPEG copy in `photoUploadPath` (or reuses a crop that is already one). Realm `Photo.localFilePath` points at that copy for display and upload.
- **Sounds:** `Sound.moveFromCacheToDocumentDirectory()` moves the recorder cache file into `soundUploadPath` (no copy).
- **Cleanup:** Deferred startup tasks wipe staging dirs and orphan synced media; see [Cache Cleanup](#cache-cleanup-deferred-startup).

For the upload pipeline after media is on disk, see `upload-system.md`.

## Key Files

| File | Purpose |
|------|---------|
| `src/appConstants/paths.ts` | Path constants under `DocumentDirectoryPath` |
| `src/realmModels/Photo.ts` | Resize for upload, local URI normalization, delete |
| `src/realmModels/ObservationPhoto.ts` | Create obs photos, upload mapping, delete |
| `src/realmModels/Sound.ts` | Move from cache, local URI normalization, delete |
| `src/realmModels/ObservationSound.ts` | Create obs sounds, upload mapping, delete |
| `src/sharedHelpers/resizeImage.ts` | Shared `@bam.tech/react-native-image-resizer` wrapper |
| `src/sharedHelpers/clearCaches.ts` | Per-directory cleanup helpers |
| `src/sharedHelpers/importedOriginalPaths.ts` | Where imported originals are, and storing their paths relative to the app container |
| `src/sharedHelpers/importedOriginals.ts` | Which imported originals are still in use, and holding them while work uses them |
| `src/sharedHelpers/usbStaging.ts` | Photos copied off a USB drive, and their expiry |
| `src/sharedHelpers/removeSyncedFilesFromDirectory.ts` | Selective delete with keep-list and size cap |
| `src/sharedHelpers/rollbackPhotos.ts` | Backup/restore of `photoUploads` during edit cancel |
| `src/sharedHelpers/shouldFetchObservationLocation.ts` | Uses source URI to decide GPS fetch |
| `src/components/hooks/useDeferredStartup.ts` | Schedules cache cleanup on app launch |
| `src/components/Camera/helpers/savePhotoToDocumentsDirectory.ts` | Camera temp → staging move |
| `src/components/Camera/helpers/savePhotosToPhotoLibrary.ts` | Optional copy to device photo library |
| `src/components/PhotoImporter/PhotoLibrary.tsx` | Gallery import and staging move |
| `src/components/PhotoSharing.tsx` | Share-extension entry point |
| `src/components/SoundRecorder/SoundRecorder.js` | Sound recording entry point |
| `src/components/Suggestions/helpers/flattenUploadParams.ts` | 640px CV resize for `score_image` |
| `src/uploaders/dataTransformation/prepareMediaForUpload.ts` | Photo/Sound → upload payload |
| `src/components/Developer/hooks/useAppSize.ts` | Developer screen directory size breakdown |
| `src/sharedHelpers/storageBreakdown.ts` | Settings > Storage Usage breakdown by category |
| `src/sharedHelpers/storageFiles.ts` | The files behind one category of that breakdown, with sizes and last-used dates (`StorageFiles.h` on iOS) |

## Filesystem Paths

All paths are defined in `src/appConstants/paths.ts` and rooted at `DocumentDirectoryPath`.

| Constant | Directory name | Purpose |
|----------|----------------|---------|
| `photoUploadPath` | `photoUploads` | Resized photos for upload; canonical storage for observation photos |
| `rotatedOriginalPhotosPath` | `rotatedOriginalPhotos` | Staging for camera-captured photos before resize |
| `photoLibraryPhotosPath` | `galleryPhotos` | Staging for photos imported from device gallery |
| `computerVisionPath` | `computerVisionSuggestions` | Resized images for `score_image` / suggestions API |
| `usbStagingPath` | `usbStaging` | Originals copied off a USB drive; imports use them in place |
| `soundUploadPath` | `soundUploads` | Sound recordings for upload |
| `rollbackPhotosPath` | `rollbackPhotos` | Temporary backup copies during observation edit cancel |
| `sentinelFilePath` | `sentinelFiles` | Debug/sentinel files (not media) |

**Note:** `photoLibraryPhotosPath` still uses the `galleryPhotos` folder name on disk (intentionally unchanged in MOB-431 to avoid cache-cleanup regressions).

## Photo Lifecycle

### Entry points

```mermaid
flowchart TD
  camera[Vision Camera temp] -->|moveFile| rotated[rotatedOriginalPhotos]
  gallery[Photos library] -->|copy original| galleryDir[galleryPhotos]
  share[Share extension URI] -->|no staging| resize
  rotated -->|on confirm Photo.resizeImageForUpload| resize[photoUploads]
  galleryDir -->|Photo.resizeImageForUpload| resize
  resize --> realmPhoto["Realm Photo.localFilePath"]
  resize --> upload[Upload via getLocalPhotoUri]
  rotated -.->|cleared on deferred startup| gone1[deleted]
  usb[USB drive] -->|copy| usbDir[usbStaging]
  usbDir -->|Photo.resizeImageForUpload| resize
  galleryDir -.->|cleared once unused| gone2[deleted]
```

**Camera flow** (`CameraContainer.tsx`, `savePhotoToDocumentsDirectory.ts`):

1. Vision Camera writes to a temp path via `takePhoto()`.
2. `savePhotoToDocumentsDirectory` **moves** (not resizes) the file into `rotatedOriginalPhotosPath` via `moveFile` and returns the new `file://` URI.
3. The URI is stored in Zustand `cameraUris` (`createObservationFlowSlice`) until the user confirms.
4. On confirm, `usePrepareStoreAndNavigate` → `createObsWithCameraPhotos` → `ObservationPhoto.createObsPhotosWithPosition(uris, { local: true })`.
5. `Photo.new(uri)` → `Photo.resizeImageForUpload(uri)` creates a max-2048px JPEG copy in `photoUploadPath`.
6. Optionally, `savePhotosToPhotoLibrary` copies camera photos to the **device photo library** (outside app document dirs).

**Gallery flow** (`PhotoLibrary.tsx`):

1. `PhotoGallery` hands over the picked photos: Photos library assets, and photos staged off a USB drive.
2. `copyImagesFromCameraRoll` copies a library photo's original bytes into `galleryPhotos` (under a new name if one of that name is already there). A staged USB photo is already a file of the app's own, so it is used where it is, in `usbStaging`, and never copied.
3. `Observation.createObservationWithPhotos` or `ObservationPhoto.createObsPhotosWithPosition(photos, { local: false })` reads `photo.image.uri`.
4. Same resize path as camera: `Photo.new` → `photoUploadPath`.

**Share extension flow** (`PhotoSharing.tsx`):

1. Share menu provides URIs (often App Group paths outside `DocumentDirectoryPath`).
2. `Observation.createObservationWithPhotos` → `ObservationPhoto.createObsPhotosWithPosition` with no intermediate staging.
3. `Photo.resizeImageForUpload` copies directly into `photoUploadPath`.

### Copies of the original

A crop keeps its untouched original for re-cropping (`cropOriginalLocalFilePath`). For an imported photo that is the imported file itself (`preserveCropOriginalPath`), referred to by a path relative to Documents; only other sources (downloads, exports in `inatCropSources`) are copied to `photoUploads/*-crop-original.jpg`. A GIF, its copy and its crop all keep the `.gif` extension: that is what tells `CachedImage` to play it and the native cropper to crop every frame (`ios/iNaturalistReactNative/GifCrop.h`). So nothing may edit, overwrite or delete a file in `galleryPhotos` or `usbStaging` on behalf of one photo.

Until they are cleaned up:

| Source | Copies on disk |
|--------|----------------|
| Camera | `rotatedOriginalPhotos` + `photoUploads` (original + resized) |
| Gallery | `galleryPhotos` + `photoUploads` (original + resized) |
| USB drive | `usbStaging` + `photoUploads` (original + resized) |
| Share | `photoUploads` only (1 copy) |

`galleryPhotos` is cleared a minute after an import or edit ends, when the app goes to the background, and on deferred startup (`watchGalleryPhotos`, `clearGalleryPhotos`). A staged USB photo expires days after its upload or removal (`usbStaging.ts`), and is deleted when the app next goes to the background. The photo picker hides a staged photo once that clock is running, or while it is on a saved observation or being imported. One only recorded as imported is shown, so an import cut short leaves none out of sight. Both keep whatever `importedOriginalsInUse` lists: photos in Group Photos or its undo, on an observation being edited, or on one not yet uploaded. Work that uses originals nothing refers to (an import copying, or being saved after Group Photos closed) must wrap itself in `holdImportedOriginals`. `rotatedOriginalPhotos` is cleared on deferred startup.

### Display and upload

- **Display:** `Photo.getLocalPhotoUri(localFilePath)` normalizes stored paths to `file://${photoUploadPath}/${filename}` so photos remain accessible after app updates.
- **In-progress Group Photos:** the persisted import holds absolute paths, so `useStore`'s `merge` re-points them at the current iOS container (`sharedHelpers/currentContainerPaths.ts`) each time it is read back.
- **Upload:** `prepareMediaForUpload` → `ObservationPhoto.mapPhotoForUpload` → `Photo.getLocalPhotoUri` → `FileUpload`.
- **Image cache seeding:** once a photo is synced, `displayLocalOrRemote*Photo` returns its remote URL rather than the local file. So that the switch is not a cold download, `uploadSingleEvidence` calls `Photo.seedImageCache` right after `photos.create` returns, and before `markRecordUploaded` sets `_synced_at`. It stores the uploaded file once in faster-image's shared Nuke `DataCache`, under the photo's `original` URL, with small `.alias` files that make its `large`, `medium` and `small` URLs read the same copy (`DataCache.storeAlias`; evicting the original un-caches them too), via the `seedCache` native method added in `patches/@candlefinance+faster-image+1.7.2.patch`. This is iOS only; on Android the method is absent and the call does nothing.
- **Release after upload:** once the whole observation has uploaded, `releaseUploadedPhotos` (`src/uploaders/utils/`) deletes the `photoUploads` copy of each photo the image cache holds and clears its `localFilePath`. It skips photos edited since, observations open for editing, and files that another observation or a Group Photos import uses; those wait for `clearSyncedMediaForUpload`, as do uncropped originals kept in `photoUploads`. On Android nothing is seeded, so nothing is released early.
- **Sound playback copies:** `AudioBirdId.normalizeSound` writes a volume-adjusted copy (`.caf`, AAC inside, or PCM for sounds outside 32–48 kHz) of each observation sound shown or played into the same folder as the Nuke `DataCache`, and updates its modification date on reuse. `trimRemoteImageCache` therefore evicts images and sounds together, least recently used first, under one limit (`remoteImageCacheMb`). It runs from `evictCaches` when the app goes to the background, at most once an hour, along with `clearExpiredCropSources`. iOS only.
- **Land cover and elevation:** `LandCover.h` saves the pieces of ESA WorldCover and Terrain Tiles that Hotspots downloads in `Caches/inatLandCover`, since they never change. Only data that could be read is saved, and a damaged file is fetched again. `HabitatMap.m` trims the folder to 50 MB, least recently used first, when the app goes to the background. iOS only.
- **Resize:** `Photo.resizeImageForUpload` caps the longest side at `uploadMaxDimension` (2048). On iOS it calls `ImageCropper.resizeForUpload`, which copies an upright JPEG already within the cap byte-for-byte (every crop, since `cropImage` scales to the cap in the same pass), and otherwise downsamples through ImageIO and encodes once at full quality, keeping the photo's colour space (Display P3 included). Android, and iOS when the native method fails, use `resizeImage` (JPEG, quality 100, `onlyScaleDown: true`).
- **Image quality rules:** every decode/encode costs a JPEG generation, so new code must not re-encode a file it could copy, must draw in the source's colour space (`drawingColorSpaceFor` in `ImageCropper.m`) rather than device RGB, and must write metadata losslessly (`ImageCropper.writeSubjectDistance` uses `CGImageDestinationCopyImageSource`; `Exify.write` on iOS re-encodes the whole image). iNaturalist keeps embedded ICC profiles, so wide-gamut uploads display correctly.

### Transient `originalPhotoUri`

`ObservationPhoto.new(uri)` sets `originalPhotoUri: uri` on the in-memory observation-create object. It records **where the photo came from**:

| Source | Typical `originalPhotoUri` path |
|--------|--------------------------------|
| Camera | `rotatedOriginalPhotosPath` |
| Gallery | `photoLibraryPhotosPath` (`galleryPhotos`), or `usbStagingPath` for a USB photo |
| Share | App Group / shared URI (outside `DocumentDirectoryPath`) |

`shouldFetchObservationLocation` uses this to decide whether to fetch GPS (camera photos without good accuracy may need location; gallery/share photos may already have EXIF location).

**Important:** `originalPhotoUri` is **not** in `ObservationPhoto.schema`. It exists only on the Zustand observation-create flow object (`RealmObservationPhotoPojo` in `types.d.ts`). It is not persisted to Realm.

## Sound Lifecycle

### Recording and storage

1. `SoundRecorder.tsx`: `react-native-nitro-sound` writes to `CachesDirectoryPath` via `startRecorder` (the app passes the path; without one, nitro-sound would write to Documents).
2. On confirm, `Observation.createObsWithSoundPath(uri)` → `ObservationSound.new(uri)` → `Sound.new(uri)`.
3. If `uri` matches `file://`, `Sound.moveFromCacheToDocumentDirectory` **moves** the file into `soundUploadPath` with a UUID basename.
4. Realm `Sound.file_url` is stored as `file://${soundUploadPath}/${filename}`.

### Upload and deletion

- **Upload:** `prepareMediaForUpload` → `ObservationSound.mapSoundForUpload` → `Sound.getLocalSoundUri`.
- **Manual delete:** `ObservationSound.deleteLocalObservationSound` → `Sound.deleteSoundFromDeviceStorage` (`unlink`).
- **Photo delete:** `ObservationPhoto.deletePhoto` → `deleteLocalPhoto` → `Photo.deletePhotoFromDeviceStorage`.

## Computer Vision / Suggestions

- `flattenUploadParams` resizes images to 640px into `computerVisionPath` for the `score_image` API.
- `clearComputerVisionPhotos` (deferred startup) removes all files in `computerVisionPath`.
- CV images created during a session may linger until the next app launch.

## Rollback Photos

When editing an existing observation, `backupObservationPhotos` copies files from `photoUploads` into `rollbackPhotos` so edits can be reverted.

- **Restore:** `restoreObservationPhotos` copies backups back and calls `clearRollbackPhotos`.
- **Cleanup:** `clearRollbackPhotos` runs on observation flow exit (`useExitObservationFlow`) and on deferred startup.

## Cache Cleanup (Deferred Startup)

Media cache cleanup is **not** in `StartupService`. It runs from `useDeferredStartup`, which schedules each task in its own `requestIdleCallback` so filesystem work does not block initial render.

| Task | Action |
|------|--------|
| `clearRotatedOriginalPhotosDirectory` | Remove all files in `rotatedOriginalPhotosPath` |
| `clearGalleryPhotos` | Remove files in `photoLibraryPhotosPath` no longer in use (also runs after an import and in the background) |
| `clearComputerVisionPhotos` | Remove all files in `computerVisionPath` |
| `clearRollbackPhotos` | Remove all files in `rollbackPhotosPath` |

### `clearSyncedMediaForUpload`

Runs when the app goes to the background, not on startup. It deletes the files in `photoUploadPath` and `soundUploadPath` that nothing uses, and does nothing during an import or upload.

### `removeSyncedFilesFromDirectory` logic

Used by `clearSyncedMediaForUpload` for `photoUploads` and `soundUploads`:

1. **Keep list:** Filenames in Group Photos or its undo, on an observation being edited, or that any saved observation still has as its photo's `localFilePath` or sound's `file_url`, and uncropped originals of observations not yet uploaded. Also any file not already found unused at least a minute earlier, since a copied file is on disk, with its old date, before anything refers to it.
2. **60-second skip:** Files modified in the last 60 seconds (`TRASHABLE_VINTAGE_MS`) are never deleted — avoids race where the file was written just before the observation was saved to Realm. Synced photos that `releaseUploadedPhotos` didn't already delete go once the observation is next downloaded, which drops its `localFilePath`.
**5GB overflow (currently unreachable):** Intended to delete largest-then-oldest files — excluding keep-list entries and files modified in the last 24h — when kept + skipped files exceed 5GB. As written the branch never runs: `deletionPromises` is not awaited, so `totalSize` is still `0` when compared against the limit and the function returns early. Don't plan around this rule until it's fixed.

## Manual Deletion

### Photo/sound removal from observation

- **Photo:** `ObservationPhoto.deletePhoto` → `deleteLocalPhoto` → `Photo.deletePhotoFromDeviceStorage`.
- **Sound:** `ObservationSound.deleteLocalObservationSound` → `Sound.deleteSoundFromDeviceStorage`.

### Observation deletion

- `Observation.deleteLocalObservation` deletes the Realm object only; it does **not** unlink associated media files.
- Orphaned files in `photoUploads` and `soundUploads` are removed by `clearSyncedMediaForUpload` once the app has been left twice (the observation no longer exists, so its filenames are not in the keep list).

## Call Chains

### Camera

`CameraContainer.takePhotoAndStoreUri` → `savePhotoToDocumentsDirectory` (move to `rotatedOriginalPhotos`) → Zustand `cameraUris` → `usePrepareStoreAndNavigate.prepareStoreAndNavigate` → `createObsWithCameraPhotos` → `ObservationPhoto.createObsPhotosWithPosition({ local: true })` → `ObservationPhoto.new(uri)` → `Photo.new(uri)` → `Photo.resizeImageForUpload` → `photoUploadPath`

### Gallery

`PhotoLibrary.handleGalleryDone` → `copyImagesFromCameraRoll` (copy to `galleryPhotos`; USB photos stay in `usbStaging`) → `Observation.createObservationWithPhotos` → `ObservationPhoto.createObsPhotosWithPosition({ local: false })` → `Photo.new(uri)` → `photoUploadPath`

### Share

`PhotoSharing` → `Observation.createObservationWithPhotos` → `ObservationPhoto.createObsPhotosWithPosition` → `Photo.new(uri)` → `photoUploadPath`

### Sound

`SoundRecorder.startRecording` → cache path → `Observation.createObsWithSoundPath(uri)` → `ObservationSound.new(uri)` → `Sound.new(uri)` → `Sound.moveFromCacheToDocumentDirectory` → `soundUploadPath`

### Upload (photo)

`prepareMediaForUpload` → `ObservationPhoto.mapPhotoForUpload` → `Photo.getLocalPhotoUri` → `FileUpload`

### Computer vision

`flattenUploadParams` → `resizeImage({ width: 640, outputPath: computerVisionPath })` → `FileUpload` for `score_image`
