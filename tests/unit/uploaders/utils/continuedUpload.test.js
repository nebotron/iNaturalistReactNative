import { AppState, DeviceEventEmitter } from "react-native";
import {
  beginContinuedTask,
  endContinuedTask,
  updateContinuedTask,
} from "sharedHelpers/continuedTask";
import useStore from "stores/useStore";
import beginContinuedUpload from "uploaders/utils/continuedUpload";

jest.mock( "sharedHelpers/continuedTask", ( ) => ( {
  beginContinuedTask: jest.fn( ),
  endContinuedTask: jest.fn( ),
  updateContinuedTask: jest.fn( ),
} ) );

const nextReport = async ( ) => {
  await jest.advanceTimersByTimeAsync( 1000 );
  const [, completed, total] = updateContinuedTask.mock.lastCall;
  return { completed, total };
};

describe( "beginContinuedUpload", ( ) => {
  let stop;
  let changeAppState;

  beforeEach( ( ) => {
    jest.useFakeTimers( );
    jest.clearAllMocks( );
    beginContinuedTask.mockResolvedValue( true );
    updateContinuedTask.mockResolvedValue( false );
    jest.spyOn( AppState, "addEventListener" ).mockImplementation( ( _event, listener ) => {
      changeAppState = listener;
      return { remove: jest.fn( ) };
    } );
    useStore.setState( {
      initialNumObservationsInQueue: 2,
      numUploadsAttempted: 2,
      totalToolbarIncrements: 4,
      totalToolbarProgress: 0,
    } );
    stop = beginContinuedUpload( );
  } );

  afterEach( ( ) => {
    stop( );
    useStore.getState( ).resetUploadObservationsSlice( );
    jest.restoreAllMocks( );
    jest.useRealTimers( );
  } );

  it( "reports bytes sent before a file finishes, and never goes backwards", async ( ) => {
    expect( await nextReport( ) ).toEqual( { completed: 0, total: 4000 } );

    DeviceEventEmitter.emit( "didSendNetworkData", [1, 500_000, 1_000_000] );
    expect( await nextReport( ) ).toEqual( { completed: 250, total: 4000 } );

    // The file is done, so the toolbar counts it instead
    DeviceEventEmitter.emit( "didCompleteNetworkResponse", [1, null, false] );
    expect( await nextReport( ) ).toEqual( { completed: 250, total: 4000 } );
    useStore.setState( { totalToolbarProgress: 0.125 } );
    expect( await nextReport( ) ).toEqual( { completed: 500, total: 4000 } );
  } );

  it( "leaves out small requests", async ( ) => {
    DeviceEventEmitter.emit( "didSendNetworkData", [1, 900, 900] );
    expect( await nextReport( ) ).toEqual( { completed: 0, total: 4000 } );
  } );

  it( "asks for another task on returning to the app after one ended", async ( ) => {
    changeAppState( "active" );
    await nextReport( );
    expect( beginContinuedTask ).toHaveBeenCalledTimes( 1 );

    updateContinuedTask.mockResolvedValue( true );
    await nextReport( );
    expect( endContinuedTask ).toHaveBeenCalledWith( "upload", false );
    changeAppState( "background" );
    expect( beginContinuedTask ).toHaveBeenCalledTimes( 1 );
    changeAppState( "active" );
    expect( beginContinuedTask ).toHaveBeenCalledTimes( 2 );
  } );

  it( "ends the task and stops reporting when uploads stop", async ( ) => {
    await nextReport( );
    stop( );
    expect( endContinuedTask ).toHaveBeenCalledWith( "upload", true );
    updateContinuedTask.mockClear( );
    await jest.advanceTimersByTimeAsync( 5000 );
    expect( updateContinuedTask ).not.toHaveBeenCalled( );
  } );
} );
