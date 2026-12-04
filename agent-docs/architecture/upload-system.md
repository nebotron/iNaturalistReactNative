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

4. **Realm Sync** (`markRecordUploaded()`) — Updates local Observation with server-assigned `id`, sets `_synced_at` timestamp, clears `needs_sync` flag. Handles Realm invalidation errors with retry. For an uploaded photo, `Photo.seedImageCache` runs first so the remote URL is already cached when screens switch to it (see `media-filesystem-lifecycle.md`).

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

**Timeout**: Each observation upload is aborted after 5 minutes (`uploadTimeoutMinutes`) without progress, via `setTimeout` + `AbortController.abort()` (`uploaders/utils/uploadAbort.ts`). The worker restarts the timer on every `INCREMENT_SINGLE_UPLOAD_PROGRESS` event for that observation, so each finished photo, sound, attachment or observation save buys another 5 minutes; the limit is on a step that stalls, not on the whole upload.

**Background execution**: On iOS 26, `useContinuedUploadTask` holds a continued-processing task (`BGContinuedProcessingTask`, `ios/iNaturalistReactNative/BackgroundUploads.m`) for the whole batch, so uploads keep running after the user leaves the app, with progress shown in system UI. It can only be requested from the foreground: a batch that starts in the background asks the next time the app is in front. If the system expires it, or the user cancels it from that UI, uploads continue under the shared ~30 s background task (`sharedHelpers/backgroundExecution.ts`), which is all older iOS versions and Android's foreground service get.

## Unsynced Detection

`Observation.filterUnsyncedObservations(realm)` queries:
```
_synced_at == null
  OR _synced_at <= _updated_at
  OR ANY observationPhotos._synced_at == null
  OR ANY observationSounds._synced_at == null
  OR ANY projectObservations._synced_at == null
  OR ANY observationFieldValues._synced_at == null
```
Results are sorted by `_created_at` **descending** (newest first) via `.sorted("_created_at", true)`. Because the upload queue is popped from the tail (see above), observations still end up uploaded oldest-first.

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

## Common Operations

### Adding error handling to upload flow
1. Define error in `src/uploaders/utils/errorHandling.ts`
2. Catch in `useUploadObservations.ts` → `uploadObservationAndCatchError()`
3. Store via `addUploadError(message, uuid)` in Zustand

### Modifying upload payload
1. Update mapper in `src/uploaders/dataTransformation/prepareObservationForUpload.ts`
2. If schema changed, also update `Observation.mapObservationForUpload()` in `src/realmModels/Observation.js`
