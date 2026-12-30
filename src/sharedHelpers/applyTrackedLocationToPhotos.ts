import { exists } from "@dr.pogodin/react-native-fs";
import * as Exify from "@lodev09/react-native-exify";
import { deleteSavedClipOf } from "components/AudioId/audioIdHistory";
import { NativeModules, Platform } from "react-native";
import type Realm from "realm";
import Observation from "realmModels/Observation";
import Photo from "realmModels/Photo";
import type { RealmObservation, RealmObservationPojo } from "realmModels/types";
import exifUri from "sharedHelpers/exifUri";
import {
  lookupImportedPhotoDeviceUri,
  normalizeDevicePhotoUri,
} from "sharedHelpers/getOriginalDevicePhotoUri";
import {
  interpolateFromUsablePoints,
  usableTrackedPointsAround,
  usableTrackedPointsQuery,
} from "sharedHelpers/interpolateTrackedLocation";
import { drainTrackedLocationFixes } from "sharedHelpers/locationHistoryTracker";
import { log } from "sharedHelpers/logger";
import observedAtMs from "sharedHelpers/observedAtMs";
import { enqueuePhotoLibraryWrite } from "sharedHelpers/promptDeleteOriginalDevicePhotos";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import withTimeout from "sharedHelpers/withTimeout";
import useStore from "stores/useStore";

const logger = log.extend( "applyTrackedLocationToPhotos" );

interface TrackedLocationMatch {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  placeGuess?: string | null;
}

interface AssetLocationUpdate {
  phUri: string;
  latitude: number;
  longitude: number;
}

const { ImageCropper } = NativeModules as {
  ImageCropper?: {
    updateAssetLocation: ( phUri: string, latitude: number, longitude: number ) => Promise<boolean>;
    updateAssetLocations?: (
      updates: AssetLocationUpdate[]
    ) => Promise<{ updated: number; requested: number }>;
  };
};

// Whether the Photos library accepts writes is a device-wide condition, but it
// is discovered once per photo: a single wedged library turned into 156 near
// identical log lines (one remote write each) across two bursts. Report the
// first of a burst and then a running count, rather than every photo.
const SUPPRESSION_WINDOW_MS = 60_000;
const suppressed: Record<string, { count: number; lastLoggedAt: number }> = {};

const reportSuppressed = ( kind: "skipped" | "failed", detail: string ) => {
  const state = suppressed[kind] ?? { count: 0, lastLoggedAt: 0 };
  state.count += 1;
  suppressed[kind] = state;
  if ( Date.now( ) - state.lastLoggedAt < SUPPRESSION_WINDOW_MS ) return;
  const verb = kind === "skipped"
    ? "Skipped"
    : "Failed";
  logger.warn(
    `${verb} updateAssetLocation for ${state.count} photo(s) in the last minute: ${detail}`,
  );
  state.lastLoggedAt = Date.now( );
  state.count = 0;
};

// An asset the user is about to have deleted doesn't need its GPS filled in
// first. Both import paths queue the originals for deletion in the store
// (`pendingGroupPhotoDeletionUris` from Group Photos and the crop editor,
// `removedOriginalDevicePhotoUris` from the obs-create flow), and the deletion
// runs seconds after the save. Writing to those assets is not just wasted
// work: each write is its own PHPhotoLibrary transaction, so a 101-photo
// import fired ~101 library writes in the moments before the deletion that
// then hung. Skipping them removes that burst from the window where the
// confirmation machinery wedges — see promptDeleteOriginalDevicePhotos.ts.
//
// Normalizing both queues per photo is O(n²) over an import, so cache the set
// against the store arrays that produced it; both are replaced immutably on
// every add, so a reference match means nothing has been queued since.
let deletionUriCache: {
  pending: string[];
  removed: string[];
  set: Set<string>;
} | null = null;

const isQueuedForDeletion = ( phUri: string ): boolean => {
  const { pendingGroupPhotoDeletionUris, removedOriginalDevicePhotoUris } = useStore.getState( );
  if (
    deletionUriCache?.pending !== pendingGroupPhotoDeletionUris
    || deletionUriCache?.removed !== removedOriginalDevicePhotoUris
  ) {
    deletionUriCache = {
      pending: pendingGroupPhotoDeletionUris,
      removed: removedOriginalDevicePhotoUris,
      set: new Set(
        [...pendingGroupPhotoDeletionUris, ...removedOriginalDevicePhotoUris]
          .map( uri => normalizeDevicePhotoUri( uri ) )
          .filter( ( uri ): uri is string => !!uri ),
      ),
    };
  }
  return deletionUriCache.set.has( phUri );
};

// Coalesces the per-photo location writes an import produces into one native
// call. Every caller below runs inside a Promise.all, so the whole burst
// arrives within a tick or two; collecting it and applying every change
// request inside a single PHPhotoLibrary.performChanges turns N transactions
// (and N chances for iOS to fail to present its confirmation) into one.
interface PendingLocationWrite extends AssetLocationUpdate {
  resolve: ( ) => void;
}
const COALESCE_WINDOW_MS = 250;

// A bulk import outruns that window. Each observation only queues its write
// after awaiting an EXIF write per photo, and those settle at wildly different
// times across a hundred photos, so the writes trickle in over seconds: the
// first few flush together and every straggler afterwards starts a new batch —
// a new transaction, and a new iOS consent alert. A caller that knows the whole
// set (an import) brackets it instead, and gets exactly one transaction for the
// lot however long the photos take to trickle through.
let locationWriteBatchDepth = 0;

// Native Photos-library writes can trigger a system confirmation dialog that
// silently never presents under certain modal states, leaving the native
// promise unresolved forever (see ImageCropper.m). That's a native-side bug
// worth fixing at the source, but this timeout is the backstop that keeps a
// stuck native call from hanging the UI (e.g. the LocationHistory screen's
// "Apply Tracked Location" button spinner) indefinitely regardless.
//
// Batching means one confirmation for the whole import rather than one per
// photo, so the wait now includes a human deciding to tap it — the old 15s was
// a timeout on a dialog nobody had to answer. Still bounded, because a
// genuinely wedged write holds the shared queue (and the deletion behind it)
// until it gives up.
const BATCH_UPDATE_TIMEOUT_MS = 45_000;

let pendingLocationWrites: PendingLocationWrite[] = [];
let coalesceTimer: ReturnType<typeof setTimeout> | null = null;

const flushLocationWrites = async ( ) => {
  const batch = pendingLocationWrites;
  pendingLocationWrites = [];
  coalesceTimer = null;
  if ( batch.length === 0 ) return;
  const updates = batch.map( ( { resolve: _resolve, ...update } ) => update );
  const startedAt = Date.now( );
  try {
    // Serialized with deletions (and other location updates) so only one
    // native Photos-library write is ever in flight — see
    // enqueuePhotoLibraryWrite in promptDeleteOriginalDevicePhotos.ts.
    const result = await enqueuePhotoLibraryWrite( ( holdChainUntil ): Promise<unknown> => {
      const nativeWrite: Promise<unknown> = ImageCropper?.updateAssetLocations
        ? ImageCropper.updateAssetLocations( updates )
        // Older builds without the batched native method still work, one
        // transaction per photo.
        : Promise.all( updates.map( u => ImageCropper?.updateAssetLocation(
          u.phUri,
          u.latitude,
          u.longitude,
        ) ) );
      // Unlike the deletion, this has no native watchdog: when the timeout
      // below fires, iOS is still holding the transaction open with nothing to
      // close it. The deletion that follows must queue behind that transaction
      // rather than open a second one in front of it — the log's worst runs are
      // a 45s location-write timeout with every deletion after it hanging.
      holdChainUntil( nativeWrite );
      return withTimeout<unknown>(
        nativeWrite,
        BATCH_UPDATE_TIMEOUT_MS,
        `updateAssetLocations for ${updates.length} photo(s)`,
      );
    } );
    // Only failures were ever logged here, so a delete that hung right after a
    // location write was indistinguishable in the log from one that hung out of
    // nowhere — and a location write is the other transaction that can leave
    // PhotoKit holding the library. One line per batch (they coalesce to a
    // handful a day), carrying whether a transaction was actually opened.
    const updated = ( result as { updated?: number } | undefined )?.updated ?? 0;
    if ( updated > 0 ) {
      logger.info(
        `updateAssetLocations wrote ${updated} of ${updates.length} `
        + `photo(s) in ${Date.now( ) - startedAt}ms`,
      );
    }
  } catch ( error ) {
    reportSuppressed( "failed", String( error instanceof Error
      ? error.message
      : error ) );
  }
  // Best-effort: callers only await this to keep the save from racing ahead of
  // the write, so a failed batch settles the same way a failed write did.
  batch.forEach( write => write.resolve( ) );
};

export const beginLocationWriteBatch = ( ) => { locationWriteBatchDepth += 1; };

// Flushes everything the bracketed work queued, as one transaction. Awaited by
// the caller, which is why a batched write doesn't have to be awaited where it
// is queued (see applyLocationToDevicePhotoLibrary): a queued write that only
// settled on flush, awaited by the very loop whose completion triggers the
// flush, would deadlock.
export const endLocationWriteBatch = async ( ) => {
  locationWriteBatchDepth = Math.max( 0, locationWriteBatchDepth - 1 );
  if ( locationWriteBatchDepth > 0 ) return;
  if ( coalesceTimer ) {
    clearTimeout( coalesceTimer );
    coalesceTimer = null;
  }
  await flushLocationWrites( );
};

// Best-effort: also fills in the location metadata on the original Photos
// library asset (if we know its ph:// identifier), so tracked-location is
// reflected in the Photos app, not just the app's own copy. The native side
// only applies to assets that are missing location, leaving photos that
// already carry their own GPS data untouched.
export const applyLocationToDevicePhotoLibrary = async (
  originalDevicePhotoUri: string | null | undefined,
  match: TrackedLocationMatch,
): Promise<void> => {
  const phUri = normalizeDevicePhotoUri( originalDevicePhotoUri );
  if ( Platform.OS !== "ios" || !phUri?.startsWith( "ph://" ) || !ImageCropper ) {
    return;
  }
  if ( isQueuedForDeletion( phUri ) ) {
    reportSuppressed( "skipped", "photo is queued for deletion after import" );
    return;
  }
  const update: AssetLocationUpdate = {
    phUri,
    latitude: match.latitude,
    longitude: match.longitude,
  };
  if ( locationWriteBatchDepth > 0 ) {
    // Held until the bracketing caller closes the batch, so a hundred photos
    // arriving over several seconds still make one transaction. Nothing waits
    // on it here — endLocationWriteBatch is what the caller awaits.
    pendingLocationWrites.push( { ...update, resolve: ( ) => {} } );
    return;
  }
  await new Promise<void>( resolve => {
    pendingLocationWrites.push( { ...update, resolve } );
    if ( !coalesceTimer ) {
      coalesceTimer = setTimeout( ( ) => { void flushLocationWrites( ); }, COALESCE_WINDOW_MS );
    }
  } );
};

const toGpsExifTags = ( { latitude, longitude, accuracy }: TrackedLocationMatch ) => ( {
  GPSLatitude: Math.abs( latitude ),
  GPSLatitudeRef: latitude >= 0
    ? "N"
    : "S",
  GPSLongitude: Math.abs( longitude ),
  GPSLongitudeRef: longitude >= 0
    ? "E"
    : "W",
  ...( accuracy != null
    ? { GPSHPositioningError: accuracy }
    : {} ),
} );

// Updates an observation's location to the matched coordinates and, as a
// best-effort side effect, writes the matching GPS data into any local photo
// files (and their originating Photos library assets). Remote-only
// observations have no local files to write, but their coordinates are still
// updated. Returns whether the observation was updated.
const applyTrackedLocationToObservation = async (
  realm: Realm,
  observation: RealmObservation,
  match: TrackedLocationMatch,
): Promise<boolean> => {
  const observationPhotos = observation.observationPhotos ?? [];
  const localUris = observationPhotos
    .map( op => Photo.getLocalPhotoUri( op.photo?.localFilePath ) )
    .filter( ( uri ): uri is string => !!uri );

  // Best-effort EXIF + Photos library updates for any local photo files.
  if ( localUris.length > 0 ) {
    const tags = toGpsExifTags( match );
    try {
      await Promise.all( localUris.map( async uri => {
        // Deleted once the photo is uploaded
        if ( await exists( stripFilePrefix( uri ) ) ) await Exify.write( exifUri( uri ), tags );
      } ) );
    } catch ( error ) {
      logger.error( "Failed to write EXIF GPS data", error );
    }

    const { importedPhotoDeviceUriByLocalUri } = useStore.getState( );
    await Promise.all( observationPhotos.map( op => {
      const localUri = Photo.getLocalPhotoUri( op.photo?.localFilePath );
      const devicePhotoUri = normalizeDevicePhotoUri( op.originalDevicePhotoUri )
        ?? lookupImportedPhotoDeviceUri( importedPhotoDeviceUriByLocalUri, localUri );
      return applyLocationToDevicePhotoLibrary( devicePhotoUri, match );
    } ) );
  }

  const mutableObservation = observation as RealmObservation & {
    _updated_at?: Date;
    needs_sync?: boolean;
  };

  // An import's first save already holds the match
  const alreadyApplied = observation.latitude === match.latitude
    && observation.longitude === match.longitude
    && ( observation.privateLatitude == null
      || ( observation.privateLatitude === match.latitude
        && observation.privateLongitude === match.longitude ) )
    && ( match.accuracy == null || observation.positional_accuracy === match.accuracy )
    && ( match.placeGuess == null || observation.place_guess === match.placeGuess );
  if ( alreadyApplied ) return true;

  safeRealmWrite( realm, ( ) => {
    mutableObservation.latitude = match.latitude;
    mutableObservation.longitude = match.longitude;
    // What an obscured observation's own location is read from once it's synced
    if ( mutableObservation.privateLatitude != null ) {
      mutableObservation.privateLatitude = match.latitude;
      mutableObservation.privateLongitude = match.longitude;
    }
    if ( match.accuracy != null ) {
      mutableObservation.positional_accuracy = match.accuracy;
    }
    if ( match.placeGuess != null ) {
      mutableObservation.place_guess = match.placeGuess;
    }
    mutableObservation._updated_at = new Date( );
    mutableObservation.needs_sync = true;
  }, "applying tracked location to observation" );

  return true;
};

// The tracked location for an observation's time, or null when it has no
// timestamp, tracking recorded no fixes, or no fix falls within the match
// window.
const findTrackedLocationMatch = (
  observation: Pick<
    RealmObservationPojo,
    "uuid" | "observed_on_string" | "observed_on" | "observationPhotos"
  >,
  realm: Realm,
): TrackedLocationMatch | null => {
  const observedOn = observation.observed_on_string ?? observation.observed_on;
  if ( !observedOn ) {
    logger.info( `No timestamp on observation ${observation.uuid}; skipping tracked location` );
    return null;
  }
  const targetMs = observedAtMs( observation );
  // Empty only when no usable fix was recorded at all. An unparseable time
  // matches nothing, and isn't a date Realm can query with.
  const usablePoints = Number.isNaN( targetMs )
    ? null
    : usableTrackedPointsAround( realm, targetMs );
  if ( usablePoints?.length === 0 ) {
    logger.info( "No usable tracked location points recorded; skipping tracked location" );
    return null;
  }
  const trackedLocation = usablePoints && interpolateFromUsablePoints( usablePoints, targetMs );
  if ( !trackedLocation ) {
    logger.info(
      `No tracked location within match window of ${observedOn} `
      + `for observation ${observation.uuid}`,
    );
  }
  return trackedLocation;
};

// Auto-fills an observation's location from tracked location history when it
// has no location of its own (i.e. its photos carried no GPS EXIF data). Used
// on import/save so a tracked location is applied automatically to both the
// observation and its Photos library assets. No-ops when the observation
// already has a location, when it has no timestamp to match against, when
// tracking recorded no fixes, or when no fix falls within the match window of
// the observation's time. Returns whether a location was applied.
export const autoApplyTrackedLocationIfMissing = async (
  realm: Realm,
  observation: RealmObservation,
): Promise<boolean> => {
  // An observation that already has a location is the ordinary case — this
  // fired 556 times in five days, carrying the user's coordinates into a shared
  // log to report that nothing happened.
  if ( observation.latitude != null && observation.longitude != null ) {
    return false;
  }

  const trackedLocation = findTrackedLocationMatch( observation, realm );
  if ( !trackedLocation ) return false;

  const applied = await applyTrackedLocationToObservation( realm, observation, trackedLocation );

  // Confirm the write actually stuck by reading the field back: this is the one
  // place we can directly catch a later write (a stale save, a remote upsert)
  // clobbering it back to null. The successful case is already covered by the
  // "Auto-filling tracked location" summary the caller logs, so only the
  // clobber — the thing worth waking up to — gets a line of its own.
  const confirmed = realm.objectForPrimaryKey<RealmObservation>( "Observation", observation.uuid );
  if ( applied && confirmed?.latitude == null ) {
    logger.warn(
      `Tracked location did not stick for observation ${observation.uuid}: `
      + "read back as null immediately after the write",
    );
  }

  return applied;
};

// Auto-fills tracked location for any observation without one, then saves
// them all.
// The location goes into the observation before its first save: saving first
// and filling afterwards left every such observation in Realm with no location
// for the seconds the fill took, which My Observations reported as
// observations missing a location. Writing the location into the photo files
// and their Photos library assets still happens after the save. Shared by
// every place that persists freshly-created observations, so the location
// auto-fill can't drift out of sync between call sites the way it has twice
// before (see git history on this file). Returns a map of uuid to the location
// that was applied, for callers that need to mirror the fill back onto their
// own in-memory copies (e.g. for a CV prefetch cache key).
export const saveObservationsAndApplyTrackedLocation = async (
  observations: RealmObservationPojo[],
  realm: Realm,
): Promise<Record<string, TrackedLocationMatch>> => {
  const matchByUuid: Record<string, TrackedLocationMatch> = {};
  try {
    const missingLocationObs = observations
      .filter( obs => obs.latitude == null || obs.longitude == null );
    if ( missingLocationObs.length > 0 ) {
      // The newest fixes may still be sitting in the native buffer waiting for
      // the tracker's drain timer, and they're the ones most likely to match a
      // photo the user just took.
      await drainTrackedLocationFixes( realm );
      logger.info(
        `Auto-filling tracked location: ${missingLocationObs.length} observation(s) `
        + `missing location, ${usableTrackedPointsQuery( realm ).length} usable tracked point(s)`,
      );
      missingLocationObs.forEach( obs => {
        const match = findTrackedLocationMatch( obs, realm );
        if ( match ) matchByUuid[obs.uuid] = match;
      } );
    }
  } catch ( error ) {
    logger.error( "Failed to auto-apply tracked location while saving observations", error );
  }

  const observationsToSave = observations.map( obs => {
    const match = matchByUuid[obs.uuid];
    if ( !match ) return obs;
    return {
      ...obs,
      latitude: match.latitude,
      longitude: match.longitude,
      ...( match.accuracy != null
        ? { positional_accuracy: match.accuracy }
        : {} ),
    };
  } );
  const saveResults = await Observation.saveLocalObservationsForUpload(
    observationsToSave,
    realm,
  );
  saveResults.forEach( ( result: PromiseSettledResult<unknown>, idx: number ) => {
    if ( result.status === "rejected" ) {
      logger.error(
        `Failed to save observation ${observations[idx]?.uuid}`,
        result.reason,
      );
    } else {
      deleteSavedClipOf( observations[idx] );
    }
  } );

  const trackedLocationByUuid: Record<string, TrackedLocationMatch> = {};
  const matchedUuids = Object.keys( matchByUuid );
  if ( matchedUuids.length === 0 ) return trackedLocationByUuid;
  // One transaction — and so one iOS consent alert — for the whole set,
  // however long its photos take to work through the EXIF write above.
  beginLocationWriteBatch( );
  try {
    await Promise.all( matchedUuids.map( async uuid => {
      try {
        const savedObs = realm.objectForPrimaryKey<RealmObservation>( "Observation", uuid );
        if ( !savedObs ) return;
        await applyTrackedLocationToObservation( realm, savedObs, matchByUuid[uuid] );
        trackedLocationByUuid[uuid] = matchByUuid[uuid];
      } catch ( error ) {
        logger.error( `Failed to auto-apply tracked location to ${uuid}`, error );
      }
    } ) );
  } finally {
    await endLocationWriteBatch( );
  }

  return trackedLocationByUuid;
};

export default applyTrackedLocationToObservation;
