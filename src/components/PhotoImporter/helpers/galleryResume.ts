import { NativeModules } from "react-native";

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

// Kept for the app session only
let lastResume: GalleryResume | null = null;

export const getLastGalleryResume = ( ) => lastResume;
export const setLastGalleryResume = ( resume: GalleryResume | null ) => {
  lastResume = resume;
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

// Why a resume can't be used, or null when it can
export const resumeInvalidReason = (
  resume: GalleryResume,
  changed: ChangedAsset[],
  isHiddenKey: ( deviceKey: string ) => boolean,
): string | null => {
  // A photo now in the skipped stretch that wasn't there before: added with
  // an older date, or its date edited into the stretch
  const arrived = changed.some( asset => asset.timestamp > resume.resumeTimestamp
    && asset.timestamp <= resume.newestTimestamp
    && !resume.skipped.has( asset.uri ) );
  if ( arrived ) return "changed";
  // A skipped photo that would now be shown, e.g. its observation was deleted
  for ( const deviceKey of resume.skipped.values( ) ) {
    if ( !isHiddenKey( deviceKey ) ) return "unhidden";
  }
  return null;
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
