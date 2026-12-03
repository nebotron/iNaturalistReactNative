import { NativeModules } from "react-native";
import { MMKV } from "react-native-mmkv";

// Lets a reopened photo picker start at the first photo it showed last time
// instead of reading every saved (hidden) photo above it again. Pages after
// the first make iOS walk the library from the top to their cursor, and each
// photo read is converted in full before the picker drops it as saved: for
// people who save most of what they shoot that was 2,100-2,900 photos and
// 3.6-6.7 s on every open (photo_gallery_slow_open, Nov 30-Dec 2).
//
// Only the photos newer than the last open's newest (fromTime) and those from
// its first shown photo down (toTime) are read. The stretch in between is
// assumed still hidden, which is checked against the Photos change history
// (PhotoLibraryChanges.m): any photo inserted or updated there since, that
// wasn't one of the skipped photos, means reading from the top as before.

export interface ChangedAsset {
  uri: string;
  // Seconds, like CameraRoll's nodes
  timestamp: number;
}

interface PhotoLibraryChangesModule {
  currentToken: ( ) => Promise<string | null>;
  changedAssetsSince: ( token: string ) => Promise<{
    assets: ChangedAsset[] | null;
    reason?: string;
  }>;
}

const nativeModule = ( ) => ( NativeModules as {
  PhotoLibraryChanges?: PhotoLibraryChangesModule;
} ).PhotoLibraryChanges;

export interface GalleryResume {
  // Change token read before the open that recorded this one read anything
  token: string;
  // Newest library photo loaded then; newer photos are read on their own
  newestTimestamp: number;
  // The first library photo shown then. Pages restart here.
  resumeTimestamp: number;
  // Every library photo above it, each hidden as saved then: the picker's
  // key (image.uri) mapped to the key it is hidden by (devicePhotoKey)
  skipped: Map<string, string>;
}

// Saved, so the first open after a relaunch resumes too. In its own store,
// left out of the iCloud backup: a change token only means anything to the
// library that issued it, and the skipped list runs to thousands of URIs.
const STORAGE_KEY = "resume";
let storage: MMKV | null = null;
const store = ( ) => {
  storage ??= new MMKV( { id: "photo-gallery-resume" } );
  return storage;
};

// skipped is stored as a list of URIs, or [uri, deviceKey] where they differ
type StoredSkipped = ( string | [string, string] )[];

const isNumber = ( value: unknown ): value is number => typeof value === "number"
  && Number.isFinite( value );

export const parseGalleryResume = ( raw: string | undefined ): GalleryResume | null => {
  if ( !raw ) return null;
  try {
    const parsed = JSON.parse( raw );
    if ( typeof parsed?.token !== "string"
      || !isNumber( parsed.newestTimestamp )
      || !isNumber( parsed.resumeTimestamp )
      || !Array.isArray( parsed.skipped ) ) {
      return null;
    }
    const skipped = new Map<string, string>( );
    ( parsed.skipped as unknown[] ).forEach( entry => {
      if ( typeof entry === "string" ) {
        skipped.set( entry, entry );
      } else if ( Array.isArray( entry )
        && typeof entry[0] === "string"
        && typeof entry[1] === "string" ) {
        skipped.set( entry[0], entry[1] );
      }
    } );
    return {
      token: parsed.token,
      newestTimestamp: parsed.newestTimestamp,
      resumeTimestamp: parsed.resumeTimestamp,
      skipped,
    };
  } catch {
    return null;
  }
};

export const serializeGalleryResume = ( resume: GalleryResume ): string => {
  const skipped: StoredSkipped = [...resume.skipped].map( ( [uri, deviceKey] ) => (
    uri === deviceKey
      ? uri
      : [uri, deviceKey]
  ) );
  return JSON.stringify( {
    token: resume.token,
    newestTimestamp: resume.newestTimestamp,
    resumeTimestamp: resume.resumeTimestamp,
    skipped,
  } );
};

// Read once, then kept in step with what is saved
let lastResume: GalleryResume | null | undefined;

export const getLastGalleryResume = ( ): GalleryResume | null => {
  if ( lastResume === undefined ) {
    try {
      lastResume = parseGalleryResume( store( ).getString( STORAGE_KEY ) );
    } catch {
      lastResume = null;
    }
  }
  return lastResume;
};

export const setLastGalleryResume = ( resume: GalleryResume | null ) => {
  lastResume = resume;
  try {
    if ( resume ) {
      store( ).set( STORAGE_KEY, serializeGalleryResume( resume ) );
    } else {
      store( ).delete( STORAGE_KEY );
    }
  } catch {
    // Still used for the rest of this session
  }
};

export const getPhotoLibraryChangeToken = async ( ): Promise<string | null> => {
  const PhotoLibraryChanges = nativeModule( );
  if ( !PhotoLibraryChanges ) return null;
  try {
    return await PhotoLibraryChanges.currentToken( );
  } catch {
    return null;
  }
};

export const getAssetsChangedSince = async ( token: string ): Promise<{
  assets: ChangedAsset[] | null;
  reason?: string;
}> => {
  const PhotoLibraryChanges = nativeModule( );
  if ( !PhotoLibraryChanges ) return { assets: null, reason: "unavailable" };
  try {
    return await PhotoLibraryChanges.changedAssetsSince( token );
  } catch {
    return { assets: null, reason: "error" };
  }
};

// The resume to start from, with any photo that has since appeared in the
// skipped stretch already hidden as saved added to its skipped photos, or why
// it can't be used.
//
// Faving an observation saves its USB photos to Photos, and puts back any of
// its photos missing from Photos (queuedDeletionAlbum.ts). Each is a new asset
// dated when it was taken, so usually inside the stretch, and is recorded as
// saved as it is created. Counting those as a change made every open after a
// fave read from the top (resume "changed": 2,400 photos, 3.6-4.4 s, Dec 2-3).
export const checkGalleryResume = (
  resume: GalleryResume,
  changed: ChangedAsset[],
  isHiddenKey: ( deviceKey: string ) => boolean,
): { resume: GalleryResume } | { reason: string } => {
  // A photo now in the skipped stretch that wasn't there before: added with
  // an older date, or its date edited into the stretch
  const arrived = changed.filter( asset => asset.timestamp > resume.resumeTimestamp
    && asset.timestamp <= resume.newestTimestamp
    && !resume.skipped.has( asset.uri ) );
  // A library asset's ph:// URI is also its device key
  if ( arrived.some( asset => !isHiddenKey( asset.uri ) ) ) return { reason: "changed" };
  // A skipped photo that would now be shown, e.g. its observation was deleted
  for ( const deviceKey of resume.skipped.values( ) ) {
    if ( !isHiddenKey( deviceKey ) ) return { reason: "unhidden" };
  }
  if ( arrived.length === 0 ) return { resume };
  // Skipped from now on too, so the next open checks they're still hidden
  const skipped = new Map( resume.skipped );
  arrived.forEach( asset => skipped.set( asset.uri, asset.uri ) );
  return { resume: { ...resume, skipped } };
};

interface ResumeNode {
  timestamp: number;
  uri: string;
  deviceKey: string | null;
  hidden: boolean;
}

// The resume for the next open, from the library photos this one loaded
// (newest first) once it has something to show. previous is the resume this
// open started from, if it used one: the photos it skipped lie between the
// newer photos and the ones read from its resume point.
export const buildGalleryResume = (
  token: string | null,
  library: ResumeNode[],
  previous: GalleryResume | null,
): GalleryResume | null => {
  if ( !token ) return null;
  const firstShown = library.findIndex( node => !node.hidden );
  if ( firstShown < 0 ) return null;
  const resumeTimestamp = library[firstShown].timestamp;
  const skipped = new Map<string, string>( );
  let newestTimestamp = library[0].timestamp;
  if ( previous && resumeTimestamp <= previous.resumeTimestamp ) {
    previous.skipped.forEach( ( deviceKey, uri ) => skipped.set( uri, deviceKey ) );
    newestTimestamp = Math.max( newestTimestamp, previous.newestTimestamp );
  }
  for ( let i = 0; i < firstShown; i += 1 ) {
    const { uri, deviceKey } = library[i];
    // Hidden without a device key can't be checked next time
    if ( !deviceKey ) return null;
    skipped.set( uri, deviceKey );
  }
  if ( skipped.size === 0 ) return null;
  return {
    token,
    newestTimestamp,
    resumeTimestamp,
    skipped,
  };
};
