import { AppState } from "react-native";
import { MMKV } from "react-native-mmkv";
import type Realm from "realm";
import type { RealmObservation } from "realmModels/types";
import { log } from "sharedHelpers/logger";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import { shortenCameraInfo } from "sharedHelpers/savedCameraInfo";

const logger = log.extend( "shortenSavedCameraInfo" );

const DONE_KEY = "done";
const store = new MMKV( { id: "shorten-camera-info" } );

// Observations per write, so leaving the app isn't held up
const BATCH_SIZE = 200;
const pause = ( ) => new Promise<void>( resolve => { setTimeout( resolve, 0 ); } );

let running = false;

// Saves the camera info of photos saved before savedCameraInfo.ts in its shorter
// form. For when the app goes to the background; stops if it's opened again, and
// goes on from there the next time. Once, as nothing saves the old form any more.
const shortenSavedCameraInfo = async ( realm?: Realm | null ) => {
  if ( running || !realm || realm.isClosed || store.getBoolean( DONE_KEY ) ) return;
  running = true;
  try {
    const observations = realm.objects<RealmObservation>( "Observation" )
      .filtered( "ANY observationPhotos.cameraInfo CONTAINS $0", "\"metadata\":[" )
      .snapshot( );
    // Can't be read once the database is closed
    const { length } = observations;
    let shortened = 0;
    let freed = 0;
    const shortenBatch = ( from: number ) => safeRealmWrite( realm, ( ) => {
      observations.slice( from, from + BATCH_SIZE ).forEach( observation => {
        // One deleted since the snapshot is no longer valid
        if ( !observation?.isValid( ) ) return;
        observation.observationPhotos?.forEach( obsPhoto => {
          if ( !obsPhoto.cameraInfo ) return;
          const shorter = shortenCameraInfo( obsPhoto.cameraInfo );
          if ( shorter === obsPhoto.cameraInfo ) return;
          shortened += 1;
          freed += obsPhoto.cameraInfo.length - shorter.length;
          obsPhoto.cameraInfo = shorter;
        } );
      } );
    }, "shortening saved camera info" );
    let next = 0;
    while ( next < length && !realm.isClosed && AppState.currentState !== "active" ) {
      shortenBatch( next );
      next += BATCH_SIZE;
      // eslint-disable-next-line no-await-in-loop
      await pause( );
    }
    const done = next >= length;
    if ( done ) store.set( DONE_KEY, true );
    logger.info( `camera_info_shortened photos=${shortened} `
      + `freedKB=${Math.round( freed / 1024 )} done=${done}` );
  } catch ( error ) {
    logger.error( "shortenSavedCameraInfo failed", error );
  } finally {
    running = false;
  }
};

export default shortenSavedCameraInfo;
