import type { PhotoIdentifier } from "@react-native-camera-roll/camera-roll";
import { NativeModules } from "react-native";
import { MMKV } from "react-native-mmkv";
import { GALLERY_RESUME_MMKV_ID } from "sharedHelpers/mmkvRecordStore";

// Lets a reopened photo picker read from the newest photo it showed last time
// down, instead of reading every saved (hidden) photo above it again. Pages
// after the first make iOS walk the library from the top to their cursor, and
// each photo read is converted in full before the picker drops it as saved:
// for people who save most of what they shoot that was 2,100-2,900 photos and
// 3.6-6.7 s on every open (photo_gallery_slow_open, Nov 30-Dec 2).
//
// Every library photo above that photo was hidden as saved when the picker
// closed. The only ones above it that can be shown now are those added, or
// whose date was edited, since: the Photos change history
// (PhotoLibraryChanges.m) lists them, and the unsaved ones among them are
// shown above the pages. A saved photo is unhidden only by Group Photos' undo
// or a failed import, which each forget the resume (clearGalleryResume), or by
// signing out, which clears its store; the next open then reads from the top.

type PhotoNode = PhotoIdentifier["node"];

export interface ChangedAsset {
  uri: string;
  // Seconds, like CameraRoll's nodes
  timestamp: number;
}

interface PhotoLibraryChangesModule {
  currentToken: ( ) => Promise<string | null>;
  changedAssetsSince: ( token: string, afterSeconds: number ) => Promise<{
    assets: ChangedAsset[] | null;
    reason?: string;
  }>;
  assetNodes: ( uris: string[] ) => Promise<PhotoNode[]>;
}

const nativeModule = ( ) => ( NativeModules as {
  PhotoLibraryChanges?: PhotoLibraryChangesModule;
} ).PhotoLibraryChanges;

export interface GalleryResume {
  // Change token read before the open that recorded this one read anything
  token: string;
  // The newest library photo shown when it closed. Pages restart here.
  resumeTimestamp: number;
}

// Saved, so the first open after a relaunch resumes too. In its own store,
// left out of the iCloud backup: a change token only means anything to the
// library that issued it.
const STORAGE_KEY = "resume-v2";
let storage: MMKV | null = null;
const store = ( ) => {
  storage ??= new MMKV( { id: GALLERY_RESUME_MMKV_ID } );
  return storage;
};

export const parseGalleryResume = ( raw: string | undefined ): GalleryResume | null => {
  if ( !raw ) return null;
  try {
    const parsed = JSON.parse( raw );
    if ( typeof parsed?.token !== "string"
      || typeof parsed.resumeTimestamp !== "number"
      || !Number.isFinite( parsed.resumeTimestamp ) ) {
      return null;
    }
    return { token: parsed.token, resumeTimestamp: parsed.resumeTimestamp };
  } catch {
    return null;
  }
};

// Read once, then kept in step with what is saved
let lastResume: GalleryResume | null | undefined;

export const getLastGalleryResume = ( ): GalleryResume | null => {
  if ( lastResume === undefined ) {
    try {
      lastResume = parseGalleryResume( store( ).getString( STORAGE_KEY ) );
      // The previous design's resume, with thousands of skipped URIs
      store( ).delete( "resume" );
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
      store( ).set( STORAGE_KEY, JSON.stringify( resume ) );
    } else {
      store( ).delete( STORAGE_KEY );
    }
  } catch {
    // Still used for the rest of this session
  }
};

// Bumped by clearGalleryResume, so a picker open while a photo was unhidden
// doesn't record a resume over it on closing: it never loaded that photo.
let clearCount = 0;
export const getGalleryResumeClearCount = ( ) => clearCount;

// For anything that makes a saved photo show in the picker again: it may be
// above the resume point, where only the change history is read
export const clearGalleryResume = ( ) => {
  clearCount += 1;
  setLastGalleryResume( null );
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

// The listed library photos added or re-dated since the token and dated after
// afterSeconds, newest first, or null and why when that can't be known
export const getAssetsChangedSince = async (
  token: string,
  afterSeconds: number,
): Promise<{
  assets: ChangedAsset[] | null;
  reason?: string;
}> => {
  const PhotoLibraryChanges = nativeModule( );
  if ( !PhotoLibraryChanges ) return { assets: null, reason: "unavailable" };
  try {
    return await PhotoLibraryChanges.changedAssetsSince( token, afterSeconds );
  } catch {
    return { assets: null, reason: "error" };
  }
};

// Picker nodes for these library URIs, newest first
export const getAssetNodes = async ( uris: string[] ): Promise<PhotoNode[]> => (
  uris.length === 0
    ? []
    : ( await nativeModule( )?.assetNodes( uris ) ) ?? []
);

// The resume for the next open: the newest library photo shown, or null when
// none is (then the next open reads from the top)
export const buildGalleryResume = (
  token: string | null,
  library: { timestamp: number; hidden: boolean }[],
): GalleryResume | null => {
  const shown = library.filter( node => !node.hidden ).map( node => node.timestamp );
  return token && shown.length > 0
    ? { token, resumeTimestamp: Math.max( ...shown ) }
    : null;
};
