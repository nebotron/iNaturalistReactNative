import { NativeModules } from "react-native";

const mockHold = jest.fn( );
const mockRelease = jest.fn( );
const mockTrackingEnabled = jest.fn( );

jest.mock( "sharedHelpers/locationHistoryTracker", ( ) => ( {
  holdForBackgroundWork: ( ...args ) => mockHold( ...args ),
  isLocationHistoryTrackingEnabled: ( ) => mockTrackingEnabled( ),
  releaseBackgroundWork: ( ...args ) => mockRelease( ...args ),
} ) );

const native = {
  begin: jest.fn( ),
  update: jest.fn( ),
  end: jest.fn( ),
  showActivity: jest.fn( ),
  endActivity: jest.fn( ),
};

describe( "continuedTask", ( ) => {
  let beginContinuedTask;
  let endContinuedTask;
  let updateContinuedTask;

  beforeAll( ( ) => {
    NativeModules.ContinuedTask = native;
    ( {
      beginContinuedTask,
      endContinuedTask,
      updateContinuedTask,
    } = require( "sharedHelpers/continuedTask" ) );
  } );

  beforeEach( ( ) => {
    jest.clearAllMocks( );
    native.begin.mockResolvedValue( true );
    native.update.mockResolvedValue( false );
    mockHold.mockResolvedValue( true );
    mockTrackingEnabled.mockReturnValue( true );
  } );

  afterEach( ( ) => {
    endContinuedTask( "upload", true );
  } );

  it( "shows its own progress, not iOS's, while location keeps the app running", async ( ) => {
    expect( await beginContinuedTask( "upload", "Uploading", "1 of 2", 2000 ) ).toBe( true );
    expect( await updateContinuedTask( "upload", 500, 2000, "2 of 2" ) ).toBe( false );
    expect( native.showActivity ).toHaveBeenLastCalledWith(
      "upload",
      "Uploading",
      "2 of 2",
      expect.any( String ),
      0.25,
    );
    endContinuedTask( "upload", true );
    expect( native.endActivity ).toHaveBeenCalledWith( "upload" );
    expect( mockRelease ).toHaveBeenCalledWith( "upload" );
    expect( native.begin ).not.toHaveBeenCalled( );
  } );

  it( "uses iOS's task when location can't keep the app running", async ( ) => {
    mockHold.mockResolvedValue( false );
    native.update.mockResolvedValue( true );
    expect( await beginContinuedTask( "upload", "Uploading", "1 of 2", 2000 ) ).toBe( true );
    expect( native.begin ).toHaveBeenCalledWith( "upload", "Uploading", "1 of 2", 2000 );
    expect( await updateContinuedTask( "upload", 500, 2000, "2 of 2" ) ).toBe( true );
    expect( native.showActivity ).not.toHaveBeenCalled( );
  } );

  it( "switches to iOS's task if location history is turned off partway", async ( ) => {
    await beginContinuedTask( "upload", "Uploading", "1 of 2", 2000 );
    mockTrackingEnabled.mockReturnValue( false );
    expect( await updateContinuedTask( "upload", 500, 2000, "2 of 2" ) ).toBe( false );
    expect( native.endActivity ).toHaveBeenCalledWith( "upload" );
    expect( mockRelease ).toHaveBeenCalledWith( "upload" );
    expect( native.begin ).toHaveBeenCalledWith( "upload", "Uploading", "2 of 2", 2000 );
  } );

  it( "leaves nothing running when ended before it has begun", async ( ) => {
    const beginning = beginContinuedTask( "upload", "Uploading", "1 of 2", 2000 );
    endContinuedTask( "upload", true );
    expect( await beginning ).toBe( false );
    expect( mockRelease ).toHaveBeenCalledWith( "upload" );
    expect( native.showActivity ).not.toHaveBeenCalled( );
    expect( native.begin ).not.toHaveBeenCalled( );
  } );
} );
