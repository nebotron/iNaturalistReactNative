import { waitFor } from "@testing-library/react-native";
import EvidenceSectionContainer from "components/ObsEdit/EvidenceSectionContainer";
import React from "react";
import fetchPlaceName from "sharedHelpers/fetchPlaceName";
import useStore from "stores/useStore";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHelpers/fetchPlaceName", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

const renderWithoutPlaceGuess = async attrs => {
  fetchPlaceName.mockResolvedValue( "Oakland" );
  const { prepareObsEdit, updateObservationKeys } = useStore.getState( );
  prepareObsEdit( factory( "LocalObservation", {
    latitude: 37.8,
    longitude: -122.2,
    place_guess: null,
    ...attrs,
  } ) );
  renderComponent(
    <EvidenceSectionContainer
      currentObservation={useStore.getState( ).currentObservation}
      isFetchingLocation={false}
      onLocationPress={jest.fn( )}
      passesEvidenceTest
      setPassesEvidenceTest={jest.fn( )}
      updateObservationKeys={updateObservationKeys}
    />,
  );
  await waitFor( ( ) => {
    expect( useStore.getState( ).currentObservation.place_guess ).toBe( "Oakland" );
  } );
};

describe( "EvidenceSectionContainer", ( ) => {
  it( "fills in a saved observation's place name without marking it edited", async ( ) => {
    await renderWithoutPlaceGuess( { _created_at: new Date( ) } );
    expect( useStore.getState( ).unsavedChanges ).toBe( false );
  } );

  it( "still marks a never-saved observation as unsaved", async ( ) => {
    await renderWithoutPlaceGuess( { _created_at: undefined } );
    expect( useStore.getState( ).unsavedChanges ).toBe( true );
  } );
} );
