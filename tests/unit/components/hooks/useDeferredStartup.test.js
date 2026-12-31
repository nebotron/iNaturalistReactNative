import { renderHook } from "@testing-library/react-native";
import useDeferredStartup from "components/hooks/useDeferredStartup";
import { AppState } from "react-native";
import { backfillDownloadedCameraInfo } from "sharedHelpers/backfillCameraInfo";
import shortenSavedCameraInfo from "sharedHelpers/shortenSavedCameraInfo";
import { timeStartupTask } from "sharedHelpers/startupTaskTimes";

jest.mock( "sharedHelpers/backfillCameraInfo", ( ) => ( {
  backfillDownloadedCameraInfo: jest.fn( async ( ) => undefined ),
} ) );
jest.mock( "sharedHelpers/shortenSavedCameraInfo", ( ) => jest.fn( async ( ) => undefined ) );
jest.mock( "sharedHelpers/clearCaches", ( ) => ( {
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
// Records the tasks without running them
jest.mock( "sharedHelpers/startupTaskTimes", ( ) => ( {
  logStartupTaskTimes: jest.fn( ),
  timeStartupTask: jest.fn( async ( ) => undefined ),
} ) );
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
    const tasks = timeStartupTask.mock.calls.map( ( [name] ) => name );
    expect( tasks ).toContain( "clearSyncedMediaForUpload" );
    expect( tasks ).not.toContain( "backfillCameraInfo" );
    listeners.forEach( listener => listener( "active" ) );
    expect( backfillDownloadedCameraInfo ).not.toHaveBeenCalled( );
    expect( shortenSavedCameraInfo ).not.toHaveBeenCalled( );

    listeners.forEach( listener => listener( "background" ) );
    expect( backfillDownloadedCameraInfo ).toHaveBeenCalledWith( "realm" );
    expect( shortenSavedCameraInfo ).toHaveBeenCalledWith( "realm" );

    unmount( );
    addEventListener.mockRestore( );
    Object.assign( global, { cancelIdleCallback, requestIdleCallback } );
  } );
} );
