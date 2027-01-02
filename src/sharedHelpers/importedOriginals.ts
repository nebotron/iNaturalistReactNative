import type Realm from "realm";
import { UNSYNCED_FILTER } from "realmModels/Observation";
import type { RealmObservation } from "realmModels/types";
import { relativeOriginalPath } from "sharedHelpers/importedOriginalPaths";
import useStore from "stores/useStore";

let holds = 0;

// Keeps every original while work is using files nothing refers to yet, or any
// more: photos being copied, or a finished import being saved in the
// background. Returns the release.
export const holdImportedOriginals = ( ): ( ) => void => {
  let held = true;
  holds += 1;
  return ( ) => {
    if ( !held ) return;
    held = false;
    holds -= 1;
  };
};

export const areImportedOriginalsHeld = ( ) => holds > 0;

// Every string in an unfinished import or an observation being edited, its files'
// paths among them
export const visitUnsavedStrings = ( visit: ( value: string ) => void ) => {
  const state = useStore.getState( );
  // A saved observation's photos link back to it (assignee), so each object is
  // looked into once
  const seen = new Set<unknown>( );
  JSON.stringify( [
    state.groupedPhotos,
    state.groupPhotosUndoStack,
    state.photoLibraryUris,
    state.evidenceToAdd,
    state.observations,
    state.currentObservation,
    state.rollbackSnapshot,
  ], ( _key, value ) => {
    if ( typeof value === "string" ) visit( value );
    if ( typeof value !== "object" || value === null ) return value;
    if ( seen.has( value ) ) return null;
    seen.add( value );
    return value;
  } );
};

// "<folder>/<name>" of every file an unfinished import, an observation being
// edited, or an observation not yet uploaded refers to
export const importedOriginalsInUse = ( realm?: Realm | null ): Set<string> => {
  const inUse = new Set<string>( );
  const add = ( value?: string | null ) => {
    const path = value && relativeOriginalPath( value );
    if ( path ) inUse.add( path );
  };
  visitUnsavedStrings( add );
  if ( realm && !realm.isClosed ) {
    realm.objects<RealmObservation>( "Observation" )
      .filtered( UNSYNCED_FILTER )
      .forEach( observation => observation.observationPhotos?.forEach( obsPhoto => {
        add( obsPhoto.originalDevicePhotoUri );
        add( obsPhoto.photo?.cropOriginalLocalFilePath );
      } ) );
  }
  return inUse;
};
