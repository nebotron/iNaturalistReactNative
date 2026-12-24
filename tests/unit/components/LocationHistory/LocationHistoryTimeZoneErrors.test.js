import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import LocationHistoryTimeZoneErrors
  from "components/LocationHistory/LocationHistoryTimeZoneErrors";
import initI18next from "i18n/initI18next";
import React from "react";
import { Alert } from "react-native";
import findTimeZoneLocationErrors, {
  fixTimeZoneLocationErrors,
} from "sharedHelpers/timeZoneLocationErrors";
import useStore from "stores/useStore";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHelpers/timeZoneLocationErrors", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
  fixTimeZoneLocationErrors: jest.fn( ),
} ) );

const navigation = { goBack: jest.fn( ), navigate: jest.fn( ) };
const synced = factory( "LocalObservation", {
  observed_on_string: "2026-12-20T13:00:00", _synced_at: new Date( ),
} );
const neverUploaded = factory( "LocalObservation", {
  observed_on_string: "2026-12-20T14:00:00", _synced_at: null,
} );
const errorFor = ( { uuid } ) => ( {
  uuid,
  from: { latitude: 1, longitude: 2 },
  to: { latitude: 3, longitude: 4 },
  distanceMeters: 12_340,
} );

describe( "LocationHistoryTimeZoneErrors", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  beforeEach( ( ) => {
    jest.clearAllMocks( );
    jest.spyOn( Alert, "alert" ).mockImplementation( ( ) => {} );
    useStore.setState( { uploadQueue: [] } );
    global.realm.write( ( ) => {
      global.realm.create( "Observation", synced, "modified" );
      global.realm.create( "Observation", neverUploaded, "modified" );
    } );
    fixTimeZoneLocationErrors.mockImplementation( async ( realm, errors ) => errors.map(
      ( { uuid } ) => realm.objectForPrimaryKey( "Observation", uuid ),
    ) );
  } );

  it( "changes nothing until asked, then uploads only what was uploaded before", async ( ) => {
    findTimeZoneLocationErrors.mockResolvedValue( {
      errors: [errorFor( synced ), errorFor( neverUploaded )], unresolvedUuids: [],
    } );
    renderComponent( <LocationHistoryTimeZoneErrors navigation={navigation} /> );
    const button = await screen.findByText( "Fix 2 Locations" );
    expect( fixTimeZoneLocationErrors ).not.toHaveBeenCalled( );

    fireEvent.press( button );
    await waitFor( ( ) => expect( navigation.goBack ).toHaveBeenCalled( ) );
    expect( useStore.getState( ).uploadQueue ).toEqual( [synced.uuid] );
  } );

  it( "shows progress while fixing", async ( ) => {
    findTimeZoneLocationErrors.mockResolvedValue( {
      errors: [errorFor( synced ), errorFor( neverUploaded )], unresolvedUuids: [],
    } );
    let finish;
    fixTimeZoneLocationErrors.mockImplementation( ( realm, errors, onProgress ) => {
      onProgress( 1 );
      return new Promise( resolve => { finish = ( ) => resolve( [] ); } );
    } );
    renderComponent( <LocationHistoryTimeZoneErrors navigation={navigation} /> );
    fireEvent.press( await screen.findByText( "Fix 2 Locations" ) );
    expect( await screen.findByText( "Fixed 1 of 2" ) ).toBeVisible( );
    finish( );
    await waitFor( ( ) => expect( navigation.goBack ).toHaveBeenCalled( ) );
  } );

  it( "leaves out unchecked observations", async ( ) => {
    findTimeZoneLocationErrors.mockResolvedValue( {
      errors: [errorFor( synced ), errorFor( neverUploaded )], unresolvedUuids: [],
    } );
    renderComponent( <LocationHistoryTimeZoneErrors navigation={navigation} /> );
    fireEvent.press( await screen.findByLabelText( synced.observed_on_string ) );
    fireEvent.press( await screen.findByText( "Fix 1 Location" ) );
    await waitFor( ( ) => expect( fixTimeZoneLocationErrors ).toHaveBeenCalledWith(
      expect.anything( ),
      [errorFor( neverUploaded )],
      expect.any( Function ),
    ) );
  } );

  it( "lists the ones it can't correct for the user to check", async ( ) => {
    findTimeZoneLocationErrors.mockResolvedValue( {
      errors: [], unresolvedUuids: [synced.uuid],
    } );
    renderComponent( <LocationHistoryTimeZoneErrors navigation={navigation} /> );
    expect( await screen.findByText( "No time zone errors found" ) ).toBeVisible( );
    fireEvent.press( screen.getByTestId( `LocationHistoryTimeZoneErrors.row.${synced.uuid}` ) );
    expect( navigation.navigate ).toHaveBeenCalledWith( "ObsDetails", { uuid: synced.uuid } );
  } );
} );
