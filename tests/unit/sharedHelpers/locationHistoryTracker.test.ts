import { NativeModules } from "react-native";
import { PERMISSIONS, RESULTS } from "react-native-permissions";
import type * as Tracker from "sharedHelpers/locationHistoryTracker";

jest.unmock( "sharedHelpers/installData" );

const load = ( LocationRelaunch?: object ) => {
  let tracker = {} as typeof Tracker;
  let checkMultiple = jest.fn( );
  jest.isolateModules( ( ) => {
    jest.requireActual( "react-native" ).NativeModules.LocationRelaunch = LocationRelaunch;
    ( { checkMultiple } = jest.requireMock( "react-native-permissions" ) );
    tracker = jest.requireActual( "sharedHelpers/locationHistoryTracker" );
  } );
  return { tracker, checkMultiple };
};

describe( "locationHistoryTracker", ( ) => {
  afterEach( ( ) => { delete NativeModules.LocationRelaunch; } );

  it( "records through the native monitor once always-on location is allowed", async ( ) => {
    const start = jest.fn( );
    const { tracker, checkMultiple } = load( {
      start, stop: jest.fn( ), drainPendingLocations: jest.fn( async ( ) => [] ),
    } );
    checkMultiple.mockImplementation( async ( asked: string[] ) => Object.fromEntries(
      asked.map( permission => [permission, RESULTS.GRANTED] ),
    ) );

    expect( await tracker.startLocationHistoryTracking( { requestPermissions: false } ) )
      .toEqual( { success: true } );
    expect( start ).toHaveBeenCalledTimes( 1 );
    expect( checkMultiple )
      .toHaveBeenLastCalledWith( [PERMISSIONS.IOS.LOCATION_ALWAYS] );
    expect( tracker.isLocationHistoryTrackingEnabled( ) ).toBe( true );
    await tracker.stopLocationHistoryTracking( );
  } );

  it( "stays off, saying why, without the native monitor", async ( ) => {
    const { tracker } = load( );
    expect( await tracker.startLocationHistoryTracking( ) )
      .toEqual( { success: false, reason: "Only available on iOS" } );
    expect( tracker.isLocationHistoryTrackingEnabled( ) ).toBe( false );
  } );
} );
