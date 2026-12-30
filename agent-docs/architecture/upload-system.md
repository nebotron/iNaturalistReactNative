# Upload System Architecture

## Overview

The upload system implements an offline-first, queue-based architecture that uploads observations sequentially while processing media in parallel. It separates media uploads from observation metadata, enforces sequential processing per observation, and revalidates authentication at each stage.

## Key Files

| File | Purpose |
|------|---------|
| `src/uploaders/observationUploader.ts` | 4-step upload pipeline (media → create/update → attach → persist) |
| `src/uploaders/mediaUploader.ts` | Media filtering, classification, parallel upload |
| `src/uploaders/dataTransformation/prepareObservationForUpload.ts` | Observation → API payload |
| `src/uploaders/dataTransformation/prepareMediaForUpload.ts` | Photo/Sound → API payload |
| `src/uploaders/annotationsUploader.ts` | Annotations: deletes removed ones, then creates new ones |
| `src/uploaders/utils/errorHandling.ts` | Error classification and recovery |
| `src/uploaders/utils/progressTracker.ts` | Event-based progress tracking |
| `src/uploaders/utils/realmSync.ts` | Post-upload Realm persistence |
| `src/stores/createUploadObservationsSlice.ts` | Zustand state (queue, status, progress) |
| `src/components/MyObservations/hooks/useUploadObservations.ts` | Entry point, upload loop control |
| `src/components/MyObservations/hooks/useSyncObservations.ts` | Server sync integration |

## Upload Pipeline (4 Steps)

Each observation follows this strict sequence:

1. **Media Upload** (`uploadObservationMedia()`) — Upload raw photos/sounds to server via `inatjs.photos.create()` / `inatjs.sounds.create()`. Processes all media in parallel via `Promise.all()`.

2. **Observation Create/Update** (`createOrUpdateObservation()`) — If `observation.wasSynced() === false`, creates via `inatjs.observations.create()`. If previously synced, updates with `ignore_photos=true`. Revalidates JWT before API call.

3. **Media Attachment** (`attachMediaToObservation()`) — Attaches uploaded media to the observation via `inatjs.observation_photos.create()` and `inatjs.observation_sounds.create()`. Handles updates to previously synced media.

4. **Realm Sync** (`markRecordUploaded()`) — Updates local Observation with server-assigned `id`, sets `_synced_at` timestamp, clears `needs_sync` flag. Handles Realm invalidation errors with retry. For an uploaded photo, `Photo.seedImageCache` runs first so the remote URL is already cached when screens switch to it (see `media-filesystem-lifecycle.md`). Each file's own mark is saved as soon as it uploads, so a retry never sends it again. The marks for *attached* media are held (`createDeferredMarks`) and saved in one Realm commit with the observation's. They are saved earlier if an attach fails, or before project records or annotations are sent.

Between steps 3 and 4, project records are sent, then annotations such as life stage and sex (`uploadAnnotations()`), chosen in ObsEdit's annotations sheet. The terms, values and the taxa they apply to are listed in `ObsEdit/helpers/annotations.ts`, copied from the API's `controlled_terms`. The server gives an annotation its own uuid, which replaces the local one, since deleting it later needs it. An annotation rejected with a 422 (already there, or not allowed for the taxon) is dropped locally instead of failing the upload; any other error fails the upload so it's retried.

## Queue & State Management

The Zustand slice (`createUploadObservationsSlice`) manages:

- `uploadQueue` — array of observation UUIDs, consumed from the **tail** (`pop()`); single UUIDs are added at the front (`unshift`), so net upload order is oldest-first rather than strictly FIFO
- `uploadStatus` — `PENDING` | `IN_PROGRESS` | `COMPLETE` | `CANCELLED`
- `currentUpload` — Observation being processed
- `abortController` — Enables cancellation via AbortSignal
- `totalUploadProgress[]` — Per-observation progress tracking
- `totalToolbarProgress` — Aggregate progress 0-1 for toolbar UI
- `errorsByUuid` — Maps UUID → array of error messages

## Upload Flow

1. `startUploadObservations()` filters unsynced observations from Realm
2. UUIDs added to queue, status set to `IN_PROGRESS`
3. An effect watches `uploadStatus`, `uploadQueue`, `currentUpload`
4. When queue has items and no current upload, pops next UUID
5. Fetches Observation from Realm, calls `uploadObservationAndCatchError()`
6. On success: removes from queue. On error: stores error, removes from queue.
7. When queue empty: `completeUploads()` → status = `COMPLETE`
8. UI resets after 5 seconds (`MS_BEFORE_TOOLBAR_RESET`)

**Timeout**: Each observation upload is limited to 5 minutes (`MS_BEFORE_UPLOAD_TIMES_OUT`) of time the app is running, counted in short timer steps in `uploaders/utils/uploadAbort.ts`. Time iOS keeps the app suspended doesn't count, so an upload can outlive the limit by the clock.

**Resuming**: A retry doesn't resend a photo or sound that an earlier attempt uploaded in the last day and that hasn't been edited since; it only attaches it (`isAlreadyUploaded` in `mediaUploader.ts`). Connections dropped while the app is in the background don't use up `withRetry` attempts.

## Unsynced Detection

`Observation.filterUnsyncedObservations(realm)` queries:
```
_synced_at == null
  OR _synced_at <= _updated_at
  OR ANY observationPhotos._synced_at == null
  OR ANY observationSounds._synced_at == null
  OR ANY projectObservations._synced_at == null
  OR ANY observationFieldValues._synced_at == null
  OR ANY annotations._synced_at == null
  OR ANY (projectObservations | observationFieldValues | annotations)._pending_deletion == true
```
Results are sorted by `_created_at` **descending** (newest first) via `.sorted("_created_at", true)`. Because the upload queue is popped from the tail (see above), observations still end up uploaded oldest-first.

## Skipped Observations

Sync never uploads an observation missing a taxon, location, date or media (`Observation.missingBasics()`), in either mode. The UUIDs it leaves out go in `skippedUploadUuids` (persisted, replaced by each sync, and dropped for an observation once its upload starts). My Observations lists them first in every list and grid, and `SkippedUploadReason` says what each is missing. The log's `sync_skipped_incomplete` line counts them by missing field.

## Error Handling

| Scenario | Recovery |
|----------|----------|
| No API Token | `RECOVERY_BY.LOGIN_AGAIN` → navigate to LoginStackNavigator |
| Network Failure | User retry (recoveryPossible=true) |
| Observation Deleted (detected by matching the error message `That observation no longer exists.`; 410 in code comments only) | Remove from queue, delete locally |
| Auth Expired | Token revalidated at each step |
| Realm Access Error | Refresh and retry once |

## Progress Tracking

Event-driven via `EventRegister`:
- `trackObservationUpload(uuid)` → emits `INCREMENT_SINGLE_UPLOAD_PROGRESS` with 0.5 increments
- `trackEvidenceUpload(uuid)` → emits for each photo/sound upload and attachment
- `trackProjectAttachment(uuid)` → emits `INCREMENT_SINGLE_UPLOAD_PROGRESS` with 0.5 increments
- Per-observation total = 1 (obs) + count(unsynced photos/sounds) × 1 + count(previously-synced-but-modified photos/sounds) × 0.5 + 0 or 1 (project attachment). (Each *unsynced* media item emits twice — once on upload, once on attach — at 0.5 each, netting 1; only already-synced-but-changed evidence contributes 0.5.)
- Toolbar progress = sum(currentIncrements) / sum(totalIncrements)

## Keep-Awake

Uses `@sayem314/react-native-keep-awake` to prevent device sleep during uploads. Activated on `setStartUploadObservations()`, deactivated on `completeUploads()` or `stopAllUploads()`.

## Uploading in the Background

- **iOS with location history on**: `uploaders/utils/continuedUpload.ts` holds a task from `sharedHelpers/continuedTask.ts` (shared with the USB import) for as long as uploads are in progress. Location updates keep the app running (`holdForWork` in `ios/iNaturalistReactNative/LocationRelaunch.h`, which stops iOS pausing them for a stationary user), and the app's own Live Activity (`ProgressActivity.swift`, drawn by the `iNaturalistReactNative-ProgressWidget` extension) shows progress in the Dynamic Island, on the Lock Screen and in the notification list. It never shows a banner.
- **iOS 26 and later with location history off**: the same task is a `BGContinuedProcessingTask` (`ContinuedTask.h`). iOS draws its progress, including a banner that apps can't turn off. It can only be requested from the foreground, so it's requested when uploads start, not when the app is backgrounded. iOS ends a task whose progress stalls, so the bytes sent of each file are reported, not just finished files.
- **If iOS or the user ends the task**, and on older iOS versions with location history off, the app gets the usual ~30 seconds from `beginBackgroundUploadTask`, then is suspended. Uploads pick up where they were when it's next opened.
- **Android**: `beginBackgroundUploadTask` runs a foreground service for as long as uploads are in progress.
- The log's `continued_upload` line says how many tasks a batch was granted and how many ended early, and `continued_task` says whether location updates held it.

## Common Operations

### Adding error handling to upload flow
1. Define error in `src/uploaders/utils/errorHandling.ts`
2. Catch in `useUploadObservations.ts` → `uploadObservationAndCatchError()`
3. Store via `addUploadError(message, uuid)` in Zustand

### Modifying upload payload
1. Update mapper in `src/uploaders/dataTransformation/prepareObservationForUpload.ts`
2. If schema changed, also update `Observation.mapObservationForUpload()` in `src/realmModels/Observation.js`
