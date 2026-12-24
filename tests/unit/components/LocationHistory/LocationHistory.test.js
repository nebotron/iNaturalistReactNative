import { screen } from "@testing-library/react-native";
import LocationHistory from "components/LocationHistory/LocationHistory";
import initI18next from "i18n/initI18next";
import React from "react";
import observedAtMs from "sharedHelpers/observedAtMs";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

let mockIsFocused = true;
jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useIsFocused: ( ) => mockIsFocused,
} ) );

// A new collection on every render, as after every write to an observation
jest.mock( "providers/contexts", ( ) => ( {
  ...jest.requireActual( "providers/contexts" ),
  RealmContext: {
    useRealm: ( ) => global.realm,
    useQuery: ( { type, query } ) => query( global.realm.objects( type ) ),
  },
} ) );

jest.mock( "sharedHelpers/observedAtMs", ( ) => ( {
  __esModule: true,
  default: jest.fn( jest.requireActual( "sharedHelpers/observedAtMs" ).default ),
} ) );

const observation = factory( "LocalObservation", {
  observed_on_string: "2026-12-20T13:00:00", latitude: 1, longitude: 2,
} );

describe( "LocationHistory", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  it( "goes through the observations again only while in sight", async ( ) => {
    global.realm.write( ( ) => {
      global.realm.create( "Observation", observation, "modified" );
    } );
    const { rerender } = renderComponent( <LocationHistory /> );
    expect( await screen.findByText( observation.observed_on_string ) ).toBeVisible( );

    observedAtMs.mockClear( );
    renderComponent( <LocationHistory />, rerender );
    expect( observedAtMs ).toHaveBeenCalled( );

    mockIsFocused = false;
    observedAtMs.mockClear( );
    renderComponent( <LocationHistory />, rerender );
    expect( observedAtMs ).not.toHaveBeenCalled( );
  } );
} );
