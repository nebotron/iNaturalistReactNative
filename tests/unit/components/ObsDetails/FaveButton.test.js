import { faker } from "@faker-js/faker";
import {
  act, fireEvent, screen, waitFor,
} from "@testing-library/react-native";
import { INatApiError } from "api/error";
import { faveObservation, unfaveObservation } from "api/observations";
import FaveButton from "components/ObsDetails/FaveButton";
import { INatIconButton } from "components/SharedComponents";
import i18next from "i18next";
import React from "react";
import { Alert } from "react-native";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";
import withRetry from "uploaders/utils/retry";

jest.mock( "api/observations", ( ) => ( {
  faveObservation: jest.fn( ),
  unfaveObservation: jest.fn( ),
} ) );

jest.mock( "uploaders/utils/retry", ( ) => jest.fn( fn => fn( ) ) );

const tapFaveOnSyncedObservation = async syncedAt => {
  faveObservation.mockResolvedValue( {} );
  const uuid = faker.string.uuid( );
  safeRealmWrite( global.realm, ( ) => {
    global.realm.create( "Observation", {
      uuid,
      id: faker.number.int( ),
      _created_at: syncedAt,
      _updated_at: syncedAt,
      _synced_at: syncedAt,
    } );
  } );
  renderComponent(
    <FaveButton
      observation={factory( "RemoteObservation", { uuid, votes: [] } )}
      currentUser={factory( "LocalUser" )}
    />,
  );
  fireEvent.press( screen.getByLabelText( i18next.t( "Add-favorite" ) ) );
  await waitFor( ( ) => expect( faveObservation ).toHaveBeenCalled( ) );
};

describe( "FaveButton", () => {
  it( "should survive no currentUser", ( ) => {
    expect(
      ( ) => renderComponent(
        <FaveButton
          observation={factory( "LocalObservation" )}
        />,
      ),
    ).not.toThrow( );
  } );

  it( "should survive no currentUser for an observation w/ existing votes", ( ) => {
    const observation = factory( "RemoteObservation", {
      votes: [factory( "RemoteVote" )],
    } );
    expect(
      ( ) => renderComponent(
        <FaveButton
          observation={observation}
        />,
      ),
    ).not.toThrow( );
  } );

  it( "shows readable text when the API error message is an object", async ( ) => {
    jest.spyOn( Alert, "alert" ).mockImplementation( ( ) => undefined );
    faveObservation.mockRejectedValue( new INatApiError( {
      status: 422,
      errors: [{ message: { error: "You can't fave this" } }],
    }, 422 ) );
    const currentUser = factory( "LocalUser" );
    renderComponent(
      <FaveButton
        observation={factory( "RemoteObservation", { votes: [] } )}
        currentUser={currentUser}
      />,
    );
    fireEvent.press( screen.getByLabelText( i18next.t( "Add-favorite" ) ) );
    await waitFor( ( ) => {
      expect( Alert.alert ).toHaveBeenCalledWith(
        i18next.t( "Error-title" ),
        "You can't fave this",
        expect.anything( ),
        expect.anything( ),
      );
    } );
  } );

  it( "sends one fave for taps that queue up before it re-renders", async ( ) => {
    faveObservation.mockClear( );
    let resolveFave;
    faveObservation.mockImplementation( ( ) => new Promise( resolve => {
      resolveFave = resolve;
    } ) );
    renderComponent(
      <FaveButton
        observation={factory( "RemoteObservation", { votes: [] } )}
        currentUser={factory( "LocalUser" )}
      />,
    );
    // Taps delivered while the JS thread is busy all run the press handler of
    // the button as last rendered, with no re-render in between, so call it
    // directly rather than through fireEvent, which re-renders after each.
    const { onPress } = screen.UNSAFE_getByType( INatIconButton ).props;
    act( ( ) => {
      onPress( );
      onPress( );
      onPress( );
      onPress( );
    } );
    await waitFor( ( ) => expect( faveObservation ).toHaveBeenCalled( ) );
    resolveFave( {} );
    expect( await screen.findByLabelText( i18next.t( "Remove-favorite" ) ) ).toBeVisible( );
    expect( faveObservation ).toHaveBeenCalledTimes( 1 );
  } );

  // TEMPORARY: remove with the duplicate-fave cleanup in FaveButton.
  describe( "duplicate faves", ( ) => {
    const renderWithOwnFaves = count => {
      const currentUser = factory( "LocalUser" );
      const votes = Array.from( { length: count }, ( ) => factory( "RemoteVote", {
        user_id: currentUser.id,
        vote_scope: null,
      } ) );
      renderComponent(
        <FaveButton
          observation={factory( "RemoteObservation", { votes } )}
          currentUser={currentUser}
        />,
      );
    };

    beforeEach( ( ) => {
      faveObservation.mockReset( );
      unfaveObservation.mockReset( );
    } );

    it( "unfaves once and faves once to leave a single fave", async ( ) => {
      faveObservation.mockResolvedValue( {} );
      unfaveObservation.mockResolvedValue( {} );
      renderWithOwnFaves( 3 );
      expect( await screen.findByLabelText( i18next.t( "Remove-favorite" ) ) ).toBeVisible( );
      expect( unfaveObservation ).toHaveBeenCalledTimes( 1 );
      expect( faveObservation ).toHaveBeenCalledTimes( 1 );
      expect( unfaveObservation.mock.invocationCallOrder[0] )
        .toBeLessThan( faveObservation.mock.invocationCallOrder[0] );
    } );

    it( "leaves a single fave alone", async ( ) => {
      renderWithOwnFaves( 1 );
      expect( await screen.findByLabelText( i18next.t( "Remove-favorite" ) ) ).toBeVisible( );
      expect( unfaveObservation ).not.toHaveBeenCalled( );
      expect( faveObservation ).not.toHaveBeenCalled( );
    } );

    it( "shows the observation unfaved if the fave after the unfave fails", async ( ) => {
      unfaveObservation.mockResolvedValue( {} );
      faveObservation.mockRejectedValue( new INatApiError( { status: 422 }, 422 ) );
      renderWithOwnFaves( 2 );
      expect( await screen.findByLabelText( i18next.t( "Add-favorite" ) ) ).toBeVisible( );
    } );
  } );

  describe( "retrying a 404", ( ) => {
    beforeEach( ( ) => {
      withRetry.mockClear( );
      faveObservation.mockClear( );
    } );

    it( "retries for an observation that just finished uploading", async ( ) => {
      await tapFaveOnSyncedObservation( new Date( ) );
      expect( withRetry ).toHaveBeenCalledWith(
        expect.any( Function ),
        { alsoRetryStatuses: [404] },
      );
    } );

    it( "does not retry for an observation uploaded long ago", async ( ) => {
      await tapFaveOnSyncedObservation( new Date( Date.now( ) - 60 * 60 * 1000 ) );
      expect( withRetry ).not.toHaveBeenCalled( );
    } );
  } );
} );
