import { act, fireEvent, screen } from "@testing-library/react-native";
import SuggestionsTaxonSearch from "components/Suggestions/SuggestionsTaxonSearch";
import i18next from "i18next";
import React from "react";
import * as useTaxonSearch from "sharedHooks/useTaxonSearch";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

// Mock inaturalistjs so we can make some fake responses
jest.mock( "inaturalistjs" );

const mockTaxaList = [
  factory( "RemoteTaxon" ),
  factory( "RemoteTaxon" ),
];

const mockIconicTaxaList = [
  factory( "RemoteTaxon" ),
  factory( "RemoteTaxon" ),
];

jest.mock( "sharedHooks/useIconicTaxa", () => ( {
  __esModule: true,
  default: ( ) => ( mockIconicTaxaList ),
} ) );

jest.mock( "sharedHooks/useTaxonSearch", () => ( {
  __esModule: true,
  default: ( ) => ( { taxa: mockTaxaList, isLoading: false } ),
} ) );

jest.mock( "sharedHooks/useTaxon", () => ( {
  __esModule: true,
  default: () => ( { taxon: mockTaxaList[0] } ),
} ) );

describe( "TaxonSearch", ( ) => {
  test( "should not have accessibility errors", async ( ) => {
    // const taxonSearch = (
    //   <SuggestionsTaxonSearch />
    // );
    // Disabled during the update to RN 0.78
    // expect( taxonSearch ).toBeAccessible( );
  } );

  it( "show taxon search results", async ( ) => {
    jest.spyOn( useTaxonSearch, "default" ).mockImplementation( () => (
      { taxa: mockTaxaList, isLoading: false } ) );
    renderComponent( <SuggestionsTaxonSearch /> );
    const input = screen.getByTestId( "SearchTaxon" );
    const taxon = mockTaxaList[0];
    fireEvent.changeText( input, "Some taxon" );
    expect( await screen.findByTestId( `Search.taxa.${taxon.id}` ) ).toBeTruthy();
  } );

  it( "offers Unknown when searching for unknown", async ( ) => {
    jest.spyOn( useTaxonSearch, "default" ).mockImplementation( () => (
      { taxa: [], isLoading: false } ) );
    renderComponent( <SuggestionsTaxonSearch /> );
    const input = screen.getByTestId( "SearchTaxon" );
    fireEvent.changeText( input, "unk" );
    expect( await screen.findByTestId( "Search.taxa.unknown" ) ).toBeVisible( );
  } );

  it( "does not offer Unknown for other searches", async ( ) => {
    jest.spyOn( useTaxonSearch, "default" ).mockImplementation( () => (
      { taxa: mockTaxaList, isLoading: false } ) );
    renderComponent( <SuggestionsTaxonSearch /> );
    const input = screen.getByTestId( "SearchTaxon" );
    // Wait out the search bar's debounce so the query reaches the list
    const typeAndWait = async text => {
      fireEvent.changeText( input, text );
      await act( async ( ) => {
        await new Promise( resolve => { setTimeout( resolve, 400 ); } );
      } );
    };
    await typeAndWait( "un" );
    expect( screen.queryByTestId( "Search.taxa.unknown" ) ).toBeNull( );
    await typeAndWait( "Some taxon" );
    expect( screen.queryByTestId( "Search.taxa.unknown" ) ).toBeNull( );
    // Sanity check that the wait is long enough for the query to apply
    await typeAndWait( "unknown" );
    expect( screen.getByTestId( "Search.taxa.unknown" ) ).toBeVisible( );
  } );

  it( "should render with no initial comment state", ( ) => {
    renderComponent( <SuggestionsTaxonSearch /> );
    const commentSection = screen.queryByText(
      i18next.t( "Your-identification-will-be-posted-with-the-following-comment" ),
    );
    expect( commentSection ).toBeFalsy( );
  } );

  describe( "while loading", () => {
    test( "should not show taxon results", async () => {
      jest.spyOn( useTaxonSearch, "default" ).mockImplementation( () => (
        { taxonList: undefined, isLoading: true } ) );
      renderComponent( <SuggestionsTaxonSearch /> );
      const input = screen.getByTestId( "SearchTaxon" );
      const taxon = mockTaxaList[0];
      const iconicTaxon = mockIconicTaxaList[0];
      fireEvent.changeText( input, "Some taxon" );
      expect( screen.queryByTestId( `Search.taxa.${taxon.id}` ) ).not.toBeTruthy();
      expect( screen.queryByTestId( `Search.taxa.${iconicTaxon.id}` ) ).not.toBeTruthy();
    } );
  } );
} );
