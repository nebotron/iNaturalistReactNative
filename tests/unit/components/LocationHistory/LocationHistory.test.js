import { screen } from "@testing-library/react-native";
import LocationHistory from "components/LocationHistory/LocationHistory";
import React from "react";
import Photo from "realmModels/Photo";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import faker from "tests/helpers/faker";
import { renderComponent } from "tests/helpers/render";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

// UNIQUE REALM SETUP
const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
jest.mock( "providers/contexts", ( ) => {
  const originalModule = jest.requireActual( "providers/contexts" );
  const { useMemo } = jest.requireActual( "react" );
  return {
    __esModule: true,
    ...originalModule,
    RealmContext: {
      ...originalModule.RealmContext,
      useRealm: ( ) => global.mockRealms[mockRealmIdentifier],
      useQuery: ( { type, query = results => results } ) => useMemo(
        ( ) => query( global.mockRealms[mockRealmIdentifier].objects( type.schema.name ) ),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [],
      ),
    },
  };
} );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );
// /UNIQUE REALM SETUP

jest.mock( "sharedHelpers/locationHistoryTracker", ( ) => ( {
  drainTrackedLocationFixes: jest.fn( ),
  startLocationHistoryTracking: jest.fn( ),
  stopLocationHistoryTracking: jest.fn( ),
  useLocationHistoryTrackingEnabled: ( ) => [false],
} ) );

const DAYS = 28;
const day = index => String( index + 1 ).padStart( 2, "0" );

describe( "LocationHistory", ( ) => {
  beforeEach( ( ) => {
    const realm = global.mockRealms[mockRealmIdentifier];
    safeRealmWrite( realm, ( ) => {
      realm.deleteAll( );
      Array.from( { length: DAYS } ).forEach( ( _unused, index ) => {
        realm.create( "Observation", {
          uuid: faker.string.uuid( ),
          latitude: 37.5,
          longitude: -122.25,
          observed_on_string: `2026-11-${day( index )}T10:00:00`,
          // Every other one is synced, and ordered by the server's time
          time_observed_at: index % 2
            ? new Date( `2026-11-${day( index )}T10:00:00` ).toISOString( )
            : null,
        } );
      } );
      realm.create( "LocationHistoryPoint", {
        uuid: faker.string.uuid( ),
        latitude: 37.5,
        longitude: -122.25,
        accuracy: 5,
        recordedAt: new Date( `2026-11-${day( DAYS - 1 )}T10:00:00` ),
      } );
    }, "saving observations in LocationHistory test" );
  } );

  it( "lists the newest observations first, compared to the tracked location", ( ) => {
    renderComponent( <LocationHistory /> );
    const dates = screen.getAllByText( /^2026-11-/ ).map( node => node.props.children );
    expect( dates.slice( 0, 4 ) ).toEqual(
      [28, 27, 26, 25].map( date => `2026-11-${date}T10:00:00` ),
    );
    // Only the newest is near a tracked fix
    expect( screen.getAllByText( /No tracked location/i ) ).toHaveLength( dates.length - 1 );
  } );

  it( "works out only the rows on screen", ( ) => {
    const photoUri = jest.spyOn( Photo, "displayLocalOrRemoteSquarePhoto" );
    renderComponent( <LocationHistory /> );
    expect( photoUri.mock.calls.length ).toBeGreaterThan( 0 );
    expect( photoUri.mock.calls.length ).toBeLessThan( DAYS );
    photoUri.mockRestore( );
  } );
} );
