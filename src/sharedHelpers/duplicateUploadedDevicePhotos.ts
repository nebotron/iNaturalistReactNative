import { clearGalleryResume } from "components/PhotoImporter/helpers/galleryResume";
import type { Asset } from "react-native-image-picker";
import type Realm from "realm";
import type { RealmObservation } from "realmModels/types";
import UploadedDevicePhotoUri from "realmModels/UploadedDevicePhotoUri";
import {
  getGalleryAssetDevicePhotoUri,
  normalizeDevicePhotoUri,
} from "sharedHelpers/getOriginalDevicePhotoUri";
import { recordMyObsUpdate, recordMyObsWalk } from "sharedHelpers/myObsWalkStats";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";

// getPreviouslyUploadedDevicePhotoUrisSet walks every saved observation's
// photos, and the picker, its preload, Group Photos and each import all ask
// for it, often with nothing
// changed in between (a background burst on build 1122.21 spent 87% of its JS
// samples here). So the full set is kept per Realm and kept up to date by
// Realm's own notifications, which cover every writer (creations and deletions
// always notify; modifications only for the key path read here).
//
// It is kept per observation (by uuid), so a changed photo list or a deleted
// observation is folded in without walking every observation again. Dropping
// the set for those instead meant every Group Photos save (which edits the
// observations it just created) left the next import to walk all ~8,300
// observations synchronously in the tap that opens the crop editor: 62% of
// that transition's JS samples on build 1215. Folding a change in twice does
// no harm, since each one sets an observation's URIs rather than adding them.
// recordUploadedDevicePhotoUris adds its rows at once, since its callers ask
// again right after it, before any notification arrives.
export const getDevicePhotoUrisFromObservation = (
  observation: Pick<RealmObservation, "observationPhotos">,
): string[] => (
  ( observation.observationPhotos ?? [] )
    .map( obsPhoto => normalizeDevicePhotoUri( obsPhoto.originalDevicePhotoUri ) )
    .filter( ( uri ): uri is string => !!uri )
);

type ObservationWithUris = Pick<RealmObservation, "uuid" | "observationPhotos">
  & { isValid?: ( ) => boolean };

interface UriSetState {
  // Index rows, which are never deleted except by forgetUploadedDevicePhotoUris
  indexed: Set<string>;
  // Observations holding at least one device photo URI, by uuid
  byObservation: Map<string, { observation: ObservationWithUris; uris: string[] }>;
  // How many of those observations hold each URI
  observationUriCounts: Map<string, number>;
}

// Which changes to an observation can change its device photo URIs. Without key
// paths Realm follows every link of every observation after each write, and the
// next write waits for it.
export const OBSERVATION_URI_KEY_PATHS = ["observationPhotos.originalDevicePhotoUri"];
// Its name in perf_myobs_walk: full walks, and why a cached set was dropped
const URI_SET_WALK = "uploadedUriSet";
let uriSetCache: {
  realm: Realm;
  state: UriSetState | null;
  stopListening: ( ) => void;
} | null = null;

const dropUriSetCache = ( realm: Realm, reason: string ) => {
  if ( uriSetCache?.realm !== realm || !uriSetCache.state ) return;
  uriSetCache.state = null;
  recordMyObsUpdate( `${URI_SET_WALK}Dropped.${reason}` );
};

const cachedStateFor = ( realm: Realm ) => ( uriSetCache?.realm === realm
  ? uriSetCache.state
  : null );

const countUris = ( counts: Map<string, number>, uris: string[], delta: number ) => {
  uris.forEach( uri => {
    const count = ( counts.get( uri ) ?? 0 ) + delta;
    if ( count > 0 ) {
      counts.set( uri, count );
    } else {
      counts.delete( uri );
    }
  } );
};

// Sets an observation's URIs to what it holds now
const setObservationUris = ( state: UriSetState, observation: ObservationWithUris ) => {
  const { uuid } = observation;
  const previous = state.byObservation.get( uuid );
  if ( previous ) countUris( state.observationUriCounts, previous.uris, -1 );
  const uris = [...new Set( getDevicePhotoUrisFromObservation( observation ) )];
  if ( uris.length === 0 ) {
    state.byObservation.delete( uuid );
    return;
  }
  state.byObservation.set( uuid, { observation, uris } );
  countUris( state.observationUriCounts, uris, 1 );
};

// Into the index part of the set, if one is cached: one that isn't is walked
// afresh with these already in Realm.
const addToUriSetCache = ( realm: Realm, uris: ( string | null | undefined )[] ) => {
  const state = cachedStateFor( realm );
  if ( !state ) return;
  uris.forEach( uri => {
    const normalized = normalizeDevicePhotoUri( uri );
    if ( normalized ) state.indexed.add( normalized );
  } );
};

// Starts watching a Realm the first time its set is asked for. Returns null for
// a Realm that can't notify (closed, or a test double), which is then always
// walked afresh.
const cacheFor = ( realm: Realm ) => {
  if ( uriSetCache?.realm === realm && !realm.isClosed ) return uriSetCache;
  if ( realm.isClosed || typeof realm.objects( "Observation" )?.addListener !== "function" ) {
    return null;
  }
  uriSetCache?.stopListening( );
  const observations = realm.objects<RealmObservation>( "Observation" );
  const indexed = realm.objects<UploadedDevicePhotoUri>( UploadedDevicePhotoUri.schema.name );
  // Called once on registration too, with no changes, which is harmless.
  const onObservationsChange: Realm.CollectionChangeCallback<RealmObservation> = (
    collection,
    changes,
  ) => {
    const state = cachedStateFor( realm );
    if ( !state ) return;
    const changed = changes.deletions.length + changes.insertions.length
      + changes.newModifications.length;
    if ( changed === 0 ) return;
    recordMyObsUpdate( URI_SET_WALK );
    if ( changes.deletions.length > 0 ) {
      // Deleted observations can't be read back, but the ones holding URIs
      // are tracked, and those report themselves invalid. Reading anything
      // else off one, even its uuid, throws.
      const tracked = [...state.byObservation];
      if ( tracked.some( ( [, { observation }] ) => typeof observation.isValid !== "function" ) ) {
        dropUriSetCache( realm, "untrackableDeletion" );
        return;
      }
      tracked.forEach( ( [uuid, { observation, uris }] ) => {
        if ( observation.isValid?.( ) ) return;
        countUris( state.observationUriCounts, uris, -1 );
        state.byObservation.delete( uuid );
      } );
    }
    [...changes.insertions, ...changes.newModifications].forEach( index => {
      const observation = collection[index];
      if ( observation ) setObservationUris( state, observation );
    } );
  };
  const onIndexedChange: Realm.CollectionChangeCallback<UploadedDevicePhotoUri> = (
    collection,
    changes,
  ) => {
    // Deleted rows are ignored: only forgetUploadedDevicePhotoUris deletes
    // them, and it takes them out of the set itself.
    // A modified row is one recorded again (uri is its primary key)
    addToUriSetCache( realm, [...changes.insertions, ...changes.newModifications]
      .map( index => collection[index]?.uri ) );
  };
  observations.addListener( onObservationsChange, OBSERVATION_URI_KEY_PATHS );
  indexed.addListener( onIndexedChange );
  uriSetCache = {
    realm,
    state: null,
    stopListening: ( ) => {
      if ( realm.isClosed ) return;
      observations.removeListener( onObservationsChange );
      indexed.removeListener( onIndexedChange );
    },
  };
  return uriSetCache;
};

export const recordUploadedDevicePhotoUris = (
  realm: Realm,
  devicePhotoUris: string[],
): void => {
  // Only URIs not indexed yet. Every save and every upload of an observation
  // records all its photos again, and rewriting a row that's already there
  // (with a fresh uploadedAt) is a disk write that changes nothing anyone
  // reads; with nothing missing, no write transaction is opened at all.
  const missingUris = [...new Set( devicePhotoUris
    .map( normalizeDevicePhotoUri )
    .filter( ( uri ): uri is string => !!uri ) )]
    .filter( uri => !realm.objectForPrimaryKey( UploadedDevicePhotoUri.schema.name, uri ) );

  if ( missingUris.length === 0 ) {
    return;
  }

  safeRealmWrite( realm, ( ) => {
    const uploadedAt = new Date( );
    missingUris.forEach( uri => {
      realm.create(
        UploadedDevicePhotoUri.schema.name,
        { uri, uploadedAt },
        "modified",
      );
    } );
  }, "recording uploaded device photo URIs" );
  addToUriSetCache( realm, missingUris );
};

// Undoes recordUploadedDevicePhotoUris for photos whose import turned out not
// to happen, so a photo that never made it into an observation isn't hidden
// from the picker forever. A photo an *earlier* observation already saved stays
// hidden regardless, since that observation still carries its device URI.
export const forgetUploadedDevicePhotoUris = (
  realm: Realm,
  devicePhotoUris: string[],
): void => {
  const normalizedUris = devicePhotoUris
    .map( normalizeDevicePhotoUri )
    .filter( ( uri ): uri is string => !!uri );

  if ( normalizedUris.length === 0 ) {
    return;
  }

  let forgotten = false;
  safeRealmWrite( realm, ( ) => {
    normalizedUris.forEach( uri => {
      const record = realm.objectForPrimaryKey( UploadedDevicePhotoUri.schema.name, uri );
      if ( record ) {
        realm.delete( record );
        forgotten = true;
      }
    } );
  }, "forgetting uploaded device photo URIs" );
  const state = cachedStateFor( realm );
  if ( forgotten && state ) {
    normalizedUris.forEach( uri => state.indexed.delete( uri ) );
  }
  // Shown in the photo picker again, maybe above where it resumes
  if ( forgotten ) clearGalleryResume( );
};

export const recordUploadedDevicePhotoUrisFromObservation = (
  realm: Realm,
  observation: Pick<RealmObservation, "observationPhotos">,
): void => {
  recordUploadedDevicePhotoUris(
    realm,
    getDevicePhotoUrisFromObservation( observation ),
  );
};

// Every index row, and every saved observation's device photo URIs, but the
// excluded ones
const collectUriSetState = (
  realm: Realm,
  excludeObservationUuids: string[],
): UriSetState => {
  const startedAt = Date.now( );
  const state: UriSetState = {
    indexed: new Set( ),
    byObservation: new Map( ),
    observationUriCounts: new Map( ),
  };

  realm.objects<UploadedDevicePhotoUri>( UploadedDevicePhotoUri.schema.name )
    .forEach( record => {
      const uri = normalizeDevicePhotoUri( record.uri );
      if ( uri ) {
        state.indexed.add( uri );
      }
    } );

  const savedObservations = realm.objects<RealmObservation>( "Observation" )
    .filtered( "NOT ( uuid IN $0 )", excludeObservationUuids );

  let observationCount = 0;
  savedObservations.forEach( observation => {
    observationCount += 1;
    setObservationUris( state, observation );
  } );

  recordMyObsWalk(
    excludeObservationUuids.length === 0
      ? URI_SET_WALK
      : `${URI_SET_WALK}Uncached`,
    Date.now( ) - startedAt,
    observationCount,
  );
  return state;
};

const uriSetFromState = ( state: UriSetState ) => new Set( [
  ...state.indexed,
  ...state.observationUriCounts.keys( ),
] );

export const getPreviouslyUploadedDevicePhotoUrisSet = (
  realm: Realm,
  excludeObservationUuids: string[] = [],
): Set<string> => {
  const cache = excludeObservationUuids.length === 0
    ? cacheFor( realm )
    : null;
  if ( !cache ) return uriSetFromState( collectUriSetState( realm, excludeObservationUuids ) );
  cache.state ??= collectUriSetState( realm, [] );
  // A new set, so a caller adding to it can't change anyone else's
  return uriSetFromState( cache.state );
};

// The same for a single photo, against a set the caller already has. An import
// that marks its photos one at a time as they land must not walk every saved
// observation once per photo to do it.
export function markDuplicatePhotoFromLibrary<T extends Asset>(
  previouslyUploadedUris: Set<string>,
  photo: { image: T },
  sourceAsset?: Asset,
): {
  image: T;
  isDuplicateUpload: boolean;
  originalDevicePhotoUri?: string;
} {
  const deviceUri = getGalleryAssetDevicePhotoUri( sourceAsset ?? photo.image );
  return {
    image: photo.image,
    isDuplicateUpload: !!( deviceUri && previouslyUploadedUris.has( deviceUri ) ),
    originalDevicePhotoUri: deviceUri ?? undefined,
  };
}

// Generic over the image so callers keep whatever they carry alongside the
// picker's own fields (e.g. the device asset's location) rather than having it
// typed away here.
export const markDuplicatePhotosFromLibrary = <T extends Asset>(
  realm: Realm,
  movedPhotos: { image: T }[],
  sourceAssets: Asset[] = [],
): {
  image: T;
  isDuplicateUpload: boolean;
  originalDevicePhotoUri?: string;
}[] => {
  const previouslyUploadedUris = getPreviouslyUploadedDevicePhotoUrisSet( realm );

  return movedPhotos.map( ( photo, index ) => markDuplicatePhotoFromLibrary(
    previouslyUploadedUris,
    photo,
    sourceAssets[index],
  ) );
};
