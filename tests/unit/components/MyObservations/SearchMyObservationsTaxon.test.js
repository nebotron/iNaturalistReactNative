import { useNetInfo } from "@react-native-community/netinfo";
import { screen, userEvent } from "@testing-library/react-native";
import SearchMyObservationsTaxon
  from "components/MyObservations/Search/SearchMyObservationsTaxon";
import initI18next from "i18n/initI18next";
import React from "react";
import useStore from "stores/useStore";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

const mockTaxon = factory( "LocalTaxon", { id: 123, name: "Calidris alba" } );
const mockUser = factory( "LocalUser" );
const mockGoBack = jest.fn( );

jest.mock( "@react-native-community/netinfo", ( ) => ( {
  __esModule: true,
  default: { configure: jest.fn( ) },
  useNetInfo: jest.fn( ),
} ) );

jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useNavigation: ( ) => ( {
    addListener: jest.fn( ( ) => jest.fn( ) ),
    canGoBack: ( ) => true,
    goBack: mockGoBack,
  } ),
} ) );

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: ( ) => mockUser,
} ) );

jest.mock( "sharedHooks/useTaxonSearch", ( ) => ( {
  __esModule: true,
  default: ( ) => ( { taxa: [mockTaxon], isLoading: false, addRecentTaxon: jest.fn( ) } ),
} ) );

const actor = userEvent.setup( );

beforeAll( async ( ) => {
  await initI18next( );
  jest.useFakeTimers( );
} );

describe( "SearchMyObservationsTaxon", ( ) => {
  it( "searches the chosen taxon while a signed-in user is offline", async ( ) => {
    useNetInfo.mockReturnValue( { isConnected: false } );
    renderComponent( <SearchMyObservationsTaxon /> );

    await actor.press(
      await screen.findByTestId( `SearchMyObservations.taxa.${mockTaxon.id}` ),
    );

    expect( useStore.getState( ).myObservations.searchedTaxon ).toEqual(
      expect.objectContaining( { id: mockTaxon.id, name: mockTaxon.name } ),
    );
    expect( mockGoBack ).toHaveBeenCalled( );
  } );
} );
