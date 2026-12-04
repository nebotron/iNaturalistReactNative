import { act, renderHook, waitFor } from "@testing-library/react-native";
import useContinuedUploadTask from "components/MyObservations/hooks/useContinuedUploadTask";
import initI18next from "i18n/initI18next";
import { AppState } from "react-native";
import {
  beginContinuedUploads,
  endContinuedUploads,
  updateContinuedUploads,
} from "sharedHelpers/continuedUploads";
import { UPLOAD_COMPLETE, UPLOAD_IN_PROGRESS } from "stores/createUploadObservationsSlice";
import useStore from "stores/useStore";

jest.mock( "sharedHelpers/continuedUploads", ( ) => ( {
  beginContinuedUploads: jest.fn( ),
  endContinuedUploads: jest.fn( ),
  updateContinuedUploads: jest.fn( ),
} ) );

let appStateListener;

const setAppState = state => {
  Object.defineProperty( AppState, "currentState", { value: state, configurable: true } );
};

const startBatch = ( ) => act( ( ) => {
  useStore.setState( {
    uploadStatus: UPLOAD_IN_PROGRESS,
    initialNumObservationsInQueue: 3,
    numUploadsAttempted: 0,
    totalToolbarProgress: 0,
  } );
} );

beforeAll( async ( ) => {
  await initI18next( );
} );

beforeEach( ( ) => {
  setAppState( "active" );
  jest.spyOn( AppState, "addEventListener" ).mockImplementation( ( _, listener ) => {
    appStateListener = listener;
    return { remove: jest.fn( ) };
  } );
  beginContinuedUploads.mockResolvedValue( true );
  updateContinuedUploads.mockResolvedValue( false );
} );

afterEach( ( ) => {
  jest.clearAllMocks( );
  useStore.getState( ).resetUploadObservationsSlice( );
} );

describe( "useContinuedUploadTask", ( ) => {
  it( "keeps a batch running in the background, reporting progress, until it ends", async ( ) => {
    renderHook( ( ) => useContinuedUploadTask( ) );
    startBatch( );
    await waitFor( ( ) => expect( beginContinuedUploads ).toHaveBeenCalledTimes( 1 ) );
    expect( beginContinuedUploads ).toHaveBeenCalledWith(
      "Upload in progress",
      expect.stringContaining( "of 3 observations" ),
      1000,
    );

    act( ( ) => {
      useStore.setState( { totalToolbarProgress: 0.25, numUploadsAttempted: 1 } );
    } );
    await waitFor( ( ) => expect( updateContinuedUploads ).toHaveBeenCalledWith(
      250,
      1000,
      expect.stringContaining( "1 of 3" ),
    ) );

    act( ( ) => {
      useStore.setState( { uploadStatus: UPLOAD_COMPLETE } );
    } );
    expect( endContinuedUploads ).toHaveBeenCalledWith( true );
  } );

  it( "asks once the app is in front, for a batch that started in the background", async ( ) => {
    setAppState( "background" );
    renderHook( ( ) => useContinuedUploadTask( ) );
    startBatch( );
    expect( beginContinuedUploads ).not.toHaveBeenCalled( );

    setAppState( "active" );
    await act( async ( ) => appStateListener( "active" ) );
    expect( beginContinuedUploads ).toHaveBeenCalledTimes( 1 );
  } );

  it( "doesn't ask again in the same batch once the task has ended", async ( ) => {
    updateContinuedUploads.mockResolvedValue( true );
    renderHook( ( ) => useContinuedUploadTask( ) );
    startBatch( );
    await waitFor( ( ) => expect( beginContinuedUploads ).toHaveBeenCalledTimes( 1 ) );

    act( ( ) => {
      useStore.setState( { totalToolbarProgress: 0.5 } );
    } );
    await waitFor( ( ) => expect( endContinuedUploads ).toHaveBeenCalledWith( false ) );

    await act( async ( ) => appStateListener( "active" ) );
    expect( beginContinuedUploads ).toHaveBeenCalledTimes( 1 );
  } );
} );
