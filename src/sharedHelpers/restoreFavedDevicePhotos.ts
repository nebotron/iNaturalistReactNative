import { NativeModules, Platform } from "react-native";
import { MMKV } from "react-native-mmkv";
import type Realm from "realm";
import type {
  RealmObservation, RealmObservationPhoto, RealmPhoto,
} from "realmModels/types";
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";
import findCropSource from "sharedHelpers/findCropSource";
import { log } from "sharedHelpers/logger";
import { enqueuePhotoLibraryWrite } from "sharedHelpers/promptDeleteOriginalDevicePhotos";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import { saveLocalPhotoToLibrary } from "sharedHelpers/usbStaging";

const logger = log.extend( "restoreFavedDevicePhotos" );

// A faved observation's photos belong in the user's Photos library. One that
// isn't there (deleted from Photos, e.g. from "Imported to iNaturalist" while
// the observation was unfaved) is saved back from the observation, and the
// copy is remembered in place of the missing asset.

const store = new MMKV( { id: "restored-device-photos" } );
// Device photo URI → the ph:// URI it was saved back to Photos as.
const RESTORED_KEY = "restoredUris";

// Parsed once and kept until the value changes. Change listeners are shared by
// every MMKV instance with this id, so a write from the iCloud restore drops
// it too.
let restoredCache: Record<string, string> | null = null;
store.addOnValueChangedListener( key => {
  if ( key === RESTORED_KEY ) restoredCache = null;
} );
const getRestored = ( ): Record<string, string> => {
  restoredCache ??= JSON.parse( store.getString( RESTORED_KEY ) ?? "{}" ) as Record<string, string>;
  return restoredCache;
};

// The asset a device photo was restored as, if it was.
export const restoredUriFor = ( deviceUri: string ): string | undefined => (
  getRestored( )[deviceUri]
);

const { ImageCropper } = NativeModules as {
  ImageCropper?: { existingAssets?: ( phUris: string[] ) => Promise<string[]> };
};

// The observation photo carrying this device photo, for something to save.
// Stored URIs may lack the ph:// that normalizeDevicePhotoUri adds.
// ObservationPhoto is embedded, so it can only be reached through its
// Observation: querying it directly threw "You cannot query an embedded
// object" for every missing photo (156 errors in a day's log).
const findObsPhoto = (
  realm: Realm,
  deviceUri: string,
): RealmObservationPhoto | undefined => {
  const uris = [deviceUri, deviceUri.replace( /^ph:\/\//, "" )];
  const observation = realm.objects<RealmObservation>( "Observation" )
    .filtered( "ANY observationPhotos.originalDevicePhotoUri IN $0", uris )[0];
  return observation?.observationPhotos
    ?.find( op => uris.includes( op.originalDevicePhotoUri ?? "" ) );
};

type PhotoFinder = ( deviceUri: string ) => RealmPhoto | null | undefined;

const restoreOne = async (
  deviceUri: string,
  photoFor: PhotoFinder,
): Promise<string | null | undefined> => {
  const photo = photoFor( deviceUri );
  // Nothing to save for a photo no longer on any observation.
  const source = photo && await findCropSource( photo );
  if ( !source ) return null;
  const local = await ensureLocalImageForCrop( source.uri, "original" );
  return enqueuePhotoLibraryWrite(
    ( ) => saveLocalPhotoToLibrary( stripFilePrefix( local ), source.crop, source.brightness ),
  );
};

// A photo whose save keeps failing for its own reasons (an undecodable file, a
// download that won't come) is tried this many times per launch, not on every
// Realm write for as long as the app is open.
const MAX_FAILURES_PER_LAUNCH = 3;
const failures = new Map<string, number>( );

const isLibraryBusy = ( error: unknown ): boolean => (
  ( error as { code?: string } | undefined )?.code === "PHOTOS_LIBRARY_BUSY"
);

// deviceUris: device photos on faved observations.
// libraryUriFor: the Photos asset each currently maps to.
// photoFor: the observation photo carrying a device photo; by default it's
// looked for across every observation.
// Resolves the new assets saved, whether any save failed and is worth trying
// again, and the device photos still to be dealt with: failed, put off for
// this launch, or not checked.
export const restoreFavedDevicePhotos = async (
  realm: Realm,
  deviceUris: string[],
  libraryUriFor: ( uri: string ) => string,
  photoFor: PhotoFinder = uri => findObsPhoto( realm, uri )?.photo,
): Promise<{ saved: string[]; failed: boolean; retry: string[] }> => {
  const none = { saved: [], failed: false, retry: [] };
  if ( Platform.OS !== "ios" || !ImageCropper?.existingAssets ) return none;
  // Staged USB photos not yet saved are saveFavedStagedPhotos' to save.
  const candidates = [...new Set( deviceUris )]
    .filter( uri => libraryUriFor( uri ).startsWith( "ph://" ) );
  if ( candidates.length === 0 ) return none;
  let existing: Set<string>;
  try {
    existing = new Set( await ImageCropper.existingAssets( candidates.map( libraryUriFor ) ) );
  } catch ( error ) {
    // Without full access a missing asset can't be told from a hidden one.
    logger.warn( "Could not check which faved photos are still in Photos", error );
    return { ...none, retry: candidates };
  }
  const saved: string[] = [];
  let failed = false;
  const gone = candidates.filter( uri => !existing.has( libraryUriFor( uri ) ) );
  const retry = gone.filter( uri => ( failures.get( uri ) ?? 0 ) >= MAX_FAILURES_PER_LAUNCH );
  const missing = gone.filter( uri => !retry.includes( uri ) );
  for ( const deviceUri of missing ) {
    if ( realm.isClosed ) {
      retry.push( deviceUri );
      // eslint-disable-next-line no-continue
      continue;
    }
    try {
      // eslint-disable-next-line no-await-in-loop
      const uri = await restoreOne( deviceUri, photoFor );
      if ( uri ) {
        store.set( RESTORED_KEY, JSON.stringify( { ...getRestored( ), [deviceUri]: uri } ) );
        restoredCache = null;
        saved.push( uri );
      }
    } catch ( error ) {
      failed = true;
      retry.push( deviceUri );
      // A busy library refused without trying; that's no mark against the photo.
      if ( !isLibraryBusy( error ) ) {
        const count = ( failures.get( deviceUri ) ?? 0 ) + 1;
        failures.set( deviceUri, count );
        logger.error(
          `Could not put a faved photo back in Photos (try ${count}/${MAX_FAILURES_PER_LAUNCH})`,
          error,
        );
      }
    }
  }
  if ( saved.length > 0 ) {
    logger.info( `Put ${saved.length} faved photo(s) back in Photos` );
  }
  return { saved, failed, retry };
};
