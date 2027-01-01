import { MMKV } from "react-native-mmkv";
import type Realm from "realm";
import Photo from "realmModels/Photo";
import type { RealmObservation, RealmObservationPhoto } from "realmModels/types";
import {
  libraryOriginalQuery, readLibraryCameraInfo,
} from "sharedHelpers/findLibraryOriginal";
import { log } from "sharedHelpers/logger";
import { readCameraInfo } from "sharedHelpers/photoCameraInfo";
import { stringifyCameraInfo } from "sharedHelpers/storedCameraInfo";

const logger = log.extend( "backfillCameraInfo" );

// Photos already read this session, so ones without settings aren't read
// again on every change to the observations.
const attempted = new Set<string>( );

// Photos no read found settings for (originals deleted, or no library photo
// matches), by when that was, so they aren't read again. A weekly retry of the
// thousands of them ran for minutes and filled 0 of 6,018 (Dec 18-26). Viewing
// a photo's settings still looks them up (useObsCameraInfo).
// Versioned: a change to how photos are matched retries every one it missed.
// v2: same-shot duplicates and obscured observations match.
const UNFILLABLE_KEY = "unfillableAt-v2";
const store = new MMKV( { id: "camera-info-backfill" } );
store.delete( "unfillableAt" );
// When the last scan of the downloaded observations that finished was started
// (backfillDownloadedCameraInfo). Versioned with the above, so a change to the
// matching scans them all again.
const SCANNED_AT_KEY = "scannedAt-v2";
let unfillable: Record<string, number> | null = null;

const getUnfillable = ( ): Record<string, number> => {
  const saved: Record<string, number> = unfillable
    ?? JSON.parse( store.getString( UNFILLABLE_KEY ) ?? "{}" );
  unfillable = saved;
  return saved;
};

// Saves the camera settings of observation photos added before they were
// saved, read from the app's local copy, else the library original (often
// deleted after upload, and downloaded from iCloud when it isn't on the
// phone), or the library photo matched to it when the app never recorded
// which one it was or that one is gone. batchSize photos are read at a time.
// Resolves whether it got through them all. keepMisses: false for reads that
// may fail only because iOS suspended the app: those photos are read again when
// they're next on screen.
const backfillCameraInfo = async (
  realm: Realm,
  observations: Iterable<RealmObservation>,
  batchSize: number,
  { keepMisses = true } = {},
): Promise<boolean> => {
  const pending: {
    obsPhoto: RealmObservationPhoto;
    local?: string;
    library: ReturnType<typeof libraryOriginalQuery>;
  }[] = [];
  const skip = getUnfillable( );
  Array.from( observations ).forEach( observation => {
    observation.observationPhotos?.forEach( obsPhoto => {
      if ( obsPhoto.cameraInfo || attempted.has( obsPhoto.uuid ) || skip[obsPhoto.uuid] ) return;
      attempted.add( obsPhoto.uuid );
      pending.push( {
        obsPhoto,
        local: Photo.getLocalPhotoUri( obsPhoto.photo?.localFilePath ) ?? undefined,
        library: libraryOriginalQuery( obsPhoto, observation ),
      } );
    } );
  } );
  if ( pending.length === 0 ) return true;
  let filled = 0;
  // Saved every so often, not per batch: the list runs to thousands.
  let unsaved = 0;
  for ( let i = 0; i < pending.length; i += batchSize ) {
    const batch = pending.slice( i, i + batchSize );
    // eslint-disable-next-line no-await-in-loop
    const infos = await Promise.all( batch.map( async ( { local, library } ) => {
      const localInfo = local
        ? await readCameraInfo( local )
        : null;
      if ( localInfo?.focusDistance ) return localInfo;
      const originalInfo = await readLibraryCameraInfo( library );
      return localInfo || originalInfo
        ? {
          ...originalInfo,
          ...Object.fromEntries( Object.entries( localInfo ?? {} ).filter( ( [, v] ) => v ) ),
        }
        : null;
    } ) );
    if ( realm.isClosed ) {
      if ( unsaved > 0 ) store.set( UNFILLABLE_KEY, JSON.stringify( skip ) );
      return false;
    }
    realm.write( ( ) => {
      batch.forEach( ( { obsPhoto }, index ) => {
        if ( infos[index] && obsPhoto.isValid( ) && !obsPhoto.cameraInfo ) {
          obsPhoto.cameraInfo = stringifyCameraInfo( infos[index] );
        }
      } );
    } );
    const misses = batch.filter( ( { obsPhoto }, index ) => !infos[index] && obsPhoto.isValid( ) );
    if ( keepMisses ) {
      misses.forEach( ( { obsPhoto } ) => { skip[obsPhoto.uuid] = Date.now( ); } );
      unsaved += misses.length;
    } else {
      misses.forEach( ( { obsPhoto } ) => attempted.delete( obsPhoto.uuid ) );
    }
    if ( unsaved >= 100 ) {
      store.set( UNFILLABLE_KEY, JSON.stringify( skip ) );
      unsaved = 0;
    }
    filled += infos.filter( Boolean ).length;
  }
  if ( unsaved > 0 ) store.set( UNFILLABLE_KEY, JSON.stringify( skip ) );
  logger.info( `camera_info_backfill filled=${filled} of=${pending.length} `
    + `unfillable=${Object.keys( skip ).length}` );
  return true;
};

// Whether backfillDownloadedCameraInfo is still going, perhaps since the app
// was last in the background. Another one would find nothing left to read and
// record the scan as finished.
let isScanning = false;

// The same for the observations downloaded or uploaded since the last time this
// finished, newest first. Photos imported on this device get their settings as
// they're imported, so only observations from the server lack them (made on
// another device, or before a reinstall). Going through every observation on
// each launch mostly found nothing. For when the app goes to the background: at
// launch it held the JS thread for up to 225 ms (25 launches, Dec 28-31).
// iOS may suspend the app partway; it goes on when the app is next opened, or
// starts over if the app was killed.
export const backfillDownloadedCameraInfo = async ( realm: Realm ): Promise<void> => {
  if ( isScanning ) return;
  isScanning = true;
  try {
    const startedAt = Date.now( );
    const scannedAt = store.getNumber( SCANNED_AT_KEY );
    const all = realm.objects<RealmObservation>( "Observation" );
    const observations = scannedAt === undefined
      ? all
      : all.filtered(
        "_synced_at >= $0 AND ANY observationPhotos.cameraInfo == nil",
        new Date( scannedAt ),
      );
    if ( await backfillCameraInfo(
      realm,
      observations.sorted( "_created_at", true ),
      3,
      { keepMisses: false },
    ) ) store.set( SCANNED_AT_KEY, startedAt );
  } catch ( error ) {
    logger.error( "backfillDownloadedCameraInfo failed", error );
  } finally {
    isScanning = false;
  }
};

export default backfillCameraInfo;
