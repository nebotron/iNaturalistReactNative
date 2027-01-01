import { renderHook } from "@testing-library/react-native";
import useDeferredStartup from "components/hooks/useDeferredStartup";
import { AppState } from "react-native";
import { backfillDownloadedCameraInfo } from "sharedHelpers/backfillCameraInfo";
import { clearSyncedMediaForUpload } from "sharedHelpers/clearCaches";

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
jest.mock( "sharedHelpers/syncFeatureFlags", ( ) => jest.fn( ) );
jest.mock( "providers/contexts", ( ) => ( {
  RealmContext: { useRealm: ( ) => "realm" },
} ) );

describe( "useDeferredStartup", ( ) => {
  it( "reads downloaded photos' camera settings on leaving the app, not at launch", ( ) => {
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
    expect( clearSyncedMediaForUpload ).toHaveBeenCalledWith( "realm" );
    listeners.forEach( listener => listener( "active" ) );
    expect( backfillDownloadedCameraInfo ).not.toHaveBeenCalled( );

    listeners.forEach( listener => listener( "background" ) );
    expect( backfillDownloadedCameraInfo ).toHaveBeenCalledWith( "realm" );

    unmount( );
    addEventListener.mockRestore( );
    Object.assign( global, { cancelIdleCallback, requestIdleCallback } );
  } );
} );
