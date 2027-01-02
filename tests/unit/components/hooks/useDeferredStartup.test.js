import { renderHook } from "@testing-library/react-native";
import useDeferredStartup from "components/hooks/useDeferredStartup";
import { AppState } from "react-native";
import { backfillDownloadedCameraInfo } from "sharedHelpers/backfillCameraInfo";
import { clearSyncedMediaForUpload, evictCaches } from "sharedHelpers/clearCaches";
import trimMmkvFiles from "sharedHelpers/trimMmkvFiles";

jest.mock( "sharedHelpers/backfillCameraInfo", ( ) => ( {
  backfillDownloadedCameraInfo: jest.fn( async ( ) => undefined ),
} ) );
jest.mock( "sharedHelpers/clearCaches", ( ) => ( {
  clearSyncedMediaForUpload: jest.fn( async ( ) => undefined ),
  evictCaches: jest.fn( async ( ) => undefined ),
  watchGalleryPhotos: jest.fn( ( ) => ( {
    clearNow: jest.fn( async ( ) => undefined ),
    stop: jest.fn( ),
  } ) ),
} ) );
jest.mock( "sharedHelpers/logStorageMetrics", ( ) => jest.fn( ) );
jest.mock( "sharedHelpers/maintainFirebaseLogs", ( ) => jest.fn( ) );
jest.mock( "sharedHelpers/importCropSamples", ( ) => ( { sendImportCrops: jest.fn( ) } ) );
jest.mock( "sharedHelpers/realmSpace", ( ) => ( { logRealmContents: jest.fn( ) } ) );
jest.mock( "sharedHelpers/trimMmkvFiles", ( ) => jest.fn( async ( ) => undefined ) );
jest.mock( "sharedHelpers/queuedDeletionAlbum", ( ) => ( {
  clearExpiredStagedPhotos: jest.fn( async ( ) => undefined ),
} ) );
jest.mock( "sharedHelpers/syncFeatureFlags", ( ) => jest.fn( ) );
jest.mock( "providers/contexts", ( ) => ( {
  RealmContext: { useRealm: ( ) => "realm" },
} ) );

describe( "useDeferredStartup", ( ) => {
  it( "leaves maintenance until the app is left", async ( ) => {
    const listeners = [];
    const addEventListener = jest.spyOn( AppState, "addEventListener" )
      .mockImplementation( ( _event, listener ) => {
        listeners.push( listener );
        return { remove: jest.fn( ) };
      } );
    const idle = [];
    const { cancelIdleCallback, requestIdleCallback } = global;
    global.requestIdleCallback = callback => idle.push( callback );
    global.cancelIdleCallback = jest.fn( );

    const { unmount } = renderHook( ( ) => useDeferredStartup( ) );
    idle.forEach( callback => callback( ) );
    listeners.forEach( listener => listener( "active" ) );
    expect( backfillDownloadedCameraInfo ).not.toHaveBeenCalled( );
    expect( clearSyncedMediaForUpload ).not.toHaveBeenCalled( );
    expect( trimMmkvFiles ).not.toHaveBeenCalled( );

    // One that fails doesn't stop the caches being evicted
    clearSyncedMediaForUpload.mockRejectedValueOnce( new Error( "no space" ) );
    listeners.forEach( listener => listener( "background" ) );
    expect( backfillDownloadedCameraInfo ).toHaveBeenCalledWith( "realm" );
    await new Promise( resolve => { setImmediate( resolve ); } );
    expect( clearSyncedMediaForUpload ).toHaveBeenCalledWith( "realm" );
    expect( evictCaches ).toHaveBeenCalledTimes( 1 );
    listeners.forEach( listener => listener( "background" ) );
    await new Promise( resolve => { setImmediate( resolve ); } );
    expect( trimMmkvFiles ).toHaveBeenCalledTimes( 1 );

    unmount( );
    addEventListener.mockRestore( );
    Object.assign( global, { cancelIdleCallback, requestIdleCallback } );
  } );
} );
