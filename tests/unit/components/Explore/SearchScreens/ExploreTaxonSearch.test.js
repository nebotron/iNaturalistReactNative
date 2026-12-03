import { fireEvent, screen } from "@testing-library/react-native";
import ExploreTaxonSearch from "components/Explore/SearchScreens/ExploreTaxonSearch";
import React from "react";
import * as useTaxon from "sharedHooks/useTaxon";
import * as useTaxonSearch from "sharedHooks/useTaxonSearch";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

jest.mock(
  "components/SharedComponents/ViewWrapper",
  () => {
    const originalModule = jest.requireActual( "components/SharedComponents/ViewWrapper" );
    return {
      __esModule: true,
      ...originalModule,
      default: function MockViewWrapper( props ) {
        const MockName = "mock-view-no-footer";
        return (
          // eslint-disable-next-line react/jsx-props-no-spreading
          <MockName {...props} testID={MockName}>
            {props.children}
          </MockName>
        );
      },
    };
  },
);

const mockTaxon = factory( "RemoteTaxon" );

describe( "ExploreTaxonSearch", ( ) => {
  beforeEach( ( ) => {
    jest.spyOn( useTaxonSearch, "default" ).mockImplementation( () => ( {
      taxa: [mockTaxon],
      isLoading: false,
      addRecentTaxon: jest.fn( ),
    } ) );
    jest.spyOn( useTaxon, "default" ).mockImplementation( () => ( {
      taxon: mockTaxon,
    } ) );
  } );

  it( "selects a taxon without crashing", async ( ) => {
    const updateTaxonFilters = jest.fn( );
    renderComponent(
      <ExploreTaxonSearch
        closeModal={jest.fn( )}
        updateTaxonFilters={updateTaxonFilters}
        taxonFilters={[]}
      />,
    );

    const input = screen.getByTestId( "SearchTaxon" );
    fireEvent.changeText( input, "Homo" );

    fireEvent.press( await screen.findByTestId( `Search.taxa.${mockTaxon.id}` ) );

    expect( updateTaxonFilters ).toHaveBeenCalledWith(
      expect.arrayContaining( [
        expect.objectContaining( {
          taxon: expect.objectContaining( { id: mockTaxon.id } ),
        } ),
      ] ),
    );
  } );

  it.each( [
    ["include when the list is empty", [], false],
    ["the last taxon's exclude state", [
      { taxon: { id: 1001 }, exclude: false },
      { taxon: { id: 1002 }, exclude: true },
    ], true],
    ["the last taxon's include state", [
      { taxon: { id: 1001 }, exclude: true },
      { taxon: { id: 1002 }, exclude: false },
    ], false],
  ] )( "adds a taxon defaulting to %s", async ( _label, taxonFilters, exclude ) => {
    const updateTaxonFilters = jest.fn( );
    renderComponent(
      <ExploreTaxonSearch
        closeModal={jest.fn( )}
        updateTaxonFilters={updateTaxonFilters}
        taxonFilters={taxonFilters}
      />,
    );

    fireEvent.changeText( screen.getByTestId( "SearchTaxon" ), "Homo" );
    fireEvent.press( await screen.findByTestId( `Search.taxa.${mockTaxon.id}` ) );

    const updated = updateTaxonFilters.mock.calls[0][0];
    expect( updated ).toHaveLength( taxonFilters.length + 1 );
    expect( updated.at( -1 ) ).toEqual( expect.objectContaining( {
      taxon: expect.objectContaining( { id: mockTaxon.id } ),
      exclude,
    } ) );
  } );

  it( "finds observations without a taxon when Unknown is chosen", async ( ) => {
    const closeModal = jest.fn( );
    const onSelectUnknown = jest.fn( );
    const updateTaxonFilters = jest.fn( );
    renderComponent(
      <ExploreTaxonSearch
        closeModal={closeModal}
        onSelectUnknown={onSelectUnknown}
        updateTaxonFilters={updateTaxonFilters}
        taxonFilters={[]}
      />,
    );

    fireEvent.changeText( screen.getByTestId( "SearchTaxon" ), "unkn" );
    fireEvent.press( await screen.findByTestId( "Search.taxa.unknown" ) );

    expect( onSelectUnknown ).toHaveBeenCalled( );
    expect( closeModal ).toHaveBeenCalled( );
    expect( updateTaxonFilters ).not.toHaveBeenCalled( );
  } );

  it( "does not offer Unknown without a handler", async ( ) => {
    renderComponent(
      <ExploreTaxonSearch closeModal={jest.fn( )} updateTaxonFilters={jest.fn( )} />,
    );

    fireEvent.changeText( screen.getByTestId( "SearchTaxon" ), "unkn" );

    expect( await screen.findByTestId( `Search.taxa.${mockTaxon.id}` ) ).toBeVisible( );
    expect( screen.queryByTestId( "Search.taxa.unknown" ) ).toBeNull( );
  } );
} );
