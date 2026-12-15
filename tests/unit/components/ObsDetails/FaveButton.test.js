import { faker } from "@faker-js/faker";
import {
  act, fireEvent, screen, waitFor,
} from "@testing-library/react-native";
import { INatApiError } from "api/error";
import { faveObservation } from "api/observations";
import FaveButton from "components/ObsDetails/FaveButton";
import { INatIconButton } from "components/SharedComponents";
import i18next from "i18next";
import React from "react";
import { Alert } from "react-native";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useStore from "stores/useStore";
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

  describe( "super-faves", ( ) => {
    const showFaveButton = votes => {
      const currentUser = factory( "LocalUser" );
      const observation = factory( "RemoteObservation", {
        votes: votes( currentUser ),
      } );
      renderComponent( <FaveButton observation={observation} currentUser={currentUser} /> );
      return observation;
    };
    const ownFave = user => [factory( "RemoteVote", { user_id: user.id, vote_scope: null } )];

    beforeEach( ( ) => {
      useStore.setState( { superFaves: {} } );
      faveObservation.mockClear( );
      faveObservation.mockResolvedValue( {} );
    } );

    it( "long-pressing an unfaved observation faves and super-faves it", async ( ) => {
      const observation = showFaveButton( ( ) => [] );
      fireEvent( screen.getByLabelText( i18next.t( "Add-favorite" ) ), "longPress" );
      expect( await screen.findByLabelText( i18next.t( "Remove-super-favorite" ) ) )
        .toBeVisible( );
      expect( faveObservation ).toHaveBeenCalledTimes( 1 );
      expect( useStore.getState( ).superFaves[observation.uuid].id ).toBe( observation.id );
    } );

    it( "tapping a super-fave steps it down to a regular fave", async ( ) => {
      const observation = showFaveButton( ownFave );
      useStore.getState( ).setSuperFave( observation.uuid, observation.id );
      fireEvent.press(
        await screen.findByLabelText( i18next.t( "Remove-super-favorite" ) ),
      );
      expect( await screen.findByLabelText( i18next.t( "Remove-favorite" ) ) ).toBeVisible( );
      expect( useStore.getState( ).superFaves[observation.uuid] ).toBeUndefined( );
      expect( faveObservation ).not.toHaveBeenCalled( );
    } );

    it( "drops the super-fave when the fave fails", async ( ) => {
      jest.spyOn( Alert, "alert" ).mockImplementation( ( ) => undefined );
      faveObservation.mockRejectedValue( new Error( "Network request failed" ) );
      const observation = showFaveButton( ( ) => [] );
      fireEvent( screen.getByLabelText( i18next.t( "Add-favorite" ) ), "longPress" );
      expect( await screen.findByLabelText( i18next.t( "Add-favorite" ) ) ).toBeVisible( );
      expect( useStore.getState( ).superFaves[observation.uuid] ).toBeUndefined( );
    } );
  } );
} );
