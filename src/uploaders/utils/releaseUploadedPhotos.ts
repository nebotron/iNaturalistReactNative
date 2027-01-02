import { NativeModules } from "react-native";
import type Realm from "realm";
import Photo from "realmModels/Photo";
import type { RealmObservation } from "realmModels/types";
import { groupedPhotoFileNamesToKeep } from "sharedHelpers/clearCaches";
import { log } from "sharedHelpers/logger";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import { unlink } from "sharedHelpers/util";
import useStore from "stores/useStore";

const logger = log.extend( "releaseUploadedPhotos" );

// The subset of urls in the image cache. Android can't tell (and doesn't put
// uploads there), so nothing is released early on it.
const cachedUrls = async ( urls: string[] ): Promise<Set<string>> => {
  const { FasterImageViewManager } = NativeModules as {
    FasterImageViewManager?: { cachedSources?: ( sources: string[] ) => Promise<string[]> };
  };
  return new Set( await FasterImageViewManager?.cachedSources?.( urls ) ?? [] );
};

const uploadedPhotos = ( realm: Realm, observationUuid: string ) => {
  if ( realm.isClosed ) return [];
  const observation = realm.objectForPrimaryKey<RealmObservation>(
    "Observation",
    observationUuid,
  );
  return Array.from( observation?.observationPhotos ?? [] )
    .filter( ( { _synced_at: attachedAt, photo } ) => !!attachedAt
      && !!photo?.url
      && !!photo._synced_at
      && !!Photo.getLocalPhotoUri( photo.localFilePath )
      && !Photo.hasLocalEdits( photo ) )
    .map( ( { photo } ) => ( {
      photo,
      cachedUrl: Photo.displayOriginalPhoto( photo.url ) as string,
      fileName: photo.localFilePath?.split( "/" ).pop( ) as string,
    } ) );
};

const isBeingEdited = ( observationUuid: string ) => {
  const { currentObservation, observations } = useStore.getState( );
  return [currentObservation, ...observations]
    .some( observation => observation?.uuid === observationUuid );
};

const isUsedElsewhere = ( realm: Realm, observationUuid: string, fileName: string ) => (
  groupedPhotoFileNamesToKeep( ).includes( fileName )
  || realm.objects( "Observation" ).filtered(
    "uuid != $0 AND ANY observationPhotos.photo.localFilePath ENDSWITH $1",
    observationUuid,
    fileName,
  ).length > 0
);

// Once an observation has uploaded, deletes this device's upload copies of its
// photos that the image cache also holds (Photo.seedImageCache), so they don't
// take up space twice until the observation is next downloaded
// (clearSyncedMediaForUpload then removes any left here). The saved path goes
// too, since some screens show the local file whenever there is one. An uncropped
// original isn't uploaded, so it stays until the app is next left.
const releaseUploadedPhotos = async ( realm: Realm, observationUuid: string ): Promise<void> => {
  try {
    const candidates = uploadedPhotos( realm, observationUuid );
    if ( candidates.length === 0 ) return;
    const cached = await cachedUrls( candidates.map( ( { cachedUrl } ) => cachedUrl ) );
    if ( cached.size === 0 || isBeingEdited( observationUuid ) ) return;
    // Read again: the photos may have been edited or replaced meanwhile. Nothing
    // else can run between here and the paths being cleared.
    const released = uploadedPhotos( realm, observationUuid )
      .filter( ( { cachedUrl, fileName } ) => cached.has( cachedUrl )
        && !isUsedElsewhere( realm, observationUuid, fileName ) )
      .map( ( { photo } ) => ( { photo, localFilePath: photo.localFilePath as string } ) );
    if ( released.length === 0 ) return;
    safeRealmWrite( realm, ( ) => {
      released.forEach( ( { photo } ) => { photo.localFilePath = undefined; } );
    }, "releasing uploaded photos in releaseUploadedPhotos" );
    await Promise.all( released.map(
      ( { localFilePath } ) => unlink( stripFilePrefix( Photo.getLocalPhotoUri( localFilePath ) ) ),
    ) );
  } catch ( error ) {
    // The upload itself is done, and clearSyncedMediaForUpload cleans up
    logger.warn( `Couldn't release uploaded photos of ${observationUuid}`, error );
  }
};

export default releaseUploadedPhotos;
