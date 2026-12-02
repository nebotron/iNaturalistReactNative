import { screen, userEvent } from "@testing-library/react-native";
import { fetchIdentifiers, fetchObservers } from "api/observations";
import { IDENTIFIERS_TAB, OBSERVERS_TAB } from "appConstants/tabs";
import ExploreUsersView
  from "components/Explore/screens/ExploreUsersView";
import initI18next from "i18n/initI18next";
import inatjs from "inaturalistjs";
import React from "react";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

const mockObservers = [
  { user: factory( "RemoteUser", { id: 1, login: "carrieseltzer" } ), observation_count: 22 },
  { user: factory( "RemoteUser", { id: 2, login: "kueda" } ), observation_count: 11 },
];

const mockIdentifiers = [
  { user: factory( "RemoteUser", { id: 3, login: "loarie" } ), count: 9 },
  { user: factory( "RemoteUser", { id: 4, login: "tiwane" } ), count: 4 },
];

const mockedNavigate = jest.fn( );
jest.mock( "@react-navigation/native", () => {
  const actualNav = jest.requireActual( "@react-navigation/native" );
  return {
    ...actualNav,
    useNavigation: () => ( { navigate: mockedNavigate } ),
  };
} );

const mockUseInfiniteScroll = jest.fn( );
jest.mock( "sharedHooks/useInfiniteScroll", () => ( {
  __esModule: true,
  default: ( ...args ) => mockUseInfiniteScroll( ...args ),
} ) );

const PARAMS = { taxon_id: 12, place_id: 1 };

const renderUsers = ( props = {} ) => renderComponent(
  <ExploreUsersView
    enabled
    isConnected
    params={PARAMS}
    tab={OBSERVERS_TAB}
    {...props}
  />,
);

const mockResults = results => mockUseInfiniteScroll.mockReturnValue( {
  data: results,
  fetchNextPage: jest.fn( ),
  isFetchingNextPage: false,
  totalResults: results.length,
} );

beforeAll( async ( ) => {
  await initI18next( );
} );

beforeEach( ( ) => {
  mockedNavigate.mockClear( );
  mockUseInfiniteScroll.mockReset( );
  mockResults( mockObservers );
} );

describe( "ExploreUsersView", ( ) => {
  describe( "observers tab", ( ) => {
    it( "lists observers with their observation counts", ( ) => {
      renderUsers( );

      expect( screen.getByText( "carrieseltzer" ) ).toBeVisible( );
      expect( screen.getByText( "22 Observations" ) ).toBeVisible( );
      expect( screen.getByText( "kueda" ) ).toBeVisible( );
    } );

    it( "navigates to a user profile when an observer is pressed", async ( ) => {
      const actor = userEvent.setup( );
      renderUsers( );

      await actor.press( screen.getByTestId( "UserProfile.1" ) );

      expect( mockedNavigate ).toHaveBeenCalledWith( "UserProfile", { userId: 1 } );
    } );

    it( "queries observers, sorted by observation count, with the search params", ( ) => {
      renderUsers( );

      const [queryKey, fetchUsers, params] = mockUseInfiniteScroll.mock.calls.at( -1 );
      expect( queryKey ).toBe( "exploreObservers" );
      expect( fetchUsers ).toBe( fetchObservers );
      expect( params.order_by ).toBe( "observation_count" );
      expect( params.taxon_id ).toBe( 12 );
      expect( params.place_id ).toBe( 1 );
    } );

    it( "queries observers sorted by species count when that sort is chosen", ( ) => {
      renderUsers( { observersSortBy: "species_count" } );

      const [, , params] = mockUseInfiniteScroll.mock.calls.at( -1 );
      expect( params.order_by ).toBe( "species_count" );
    } );

    describe( "sorted by species count", ( ) => {
      // The API gives the page size as total_results in this sort
      const observersPage = ( page, count ) => ( {
        page,
        per_page: 20,
        total_results: count,
        results: Array.from( { length: count }, ( _, i ) => ( {
          observation_count: 1,
          species_count: 1,
          user: { id: page * 100 + i, login: `user${i}` },
        } ) ),
      } );
      const originalObservers = inatjs.observations.observers.getMockImplementation( );
      beforeEach( ( ) => {
        inatjs.observations.observers.mockClear( );
      } );
      afterEach( ( ) => {
        inatjs.observations.observers.mockImplementation( originalObservers );
      } );

      const fetchSpeciesPage = async page => {
        renderUsers( { observersSortBy: "species_count" } );
        const [, fetchUsers, params] = mockUseInfiniteScroll.mock.calls.at( -1 );
        return fetchUsers( { ...params, per_page: 20, page }, {} );
      };

      it( "counts every observer on the first page, with a request for the total", async ( ) => {
        inatjs.observations.observers.mockImplementation( async params => (
          params.per_page === 0
            ? { ...observersPage( 1, 0 ), total_results: 1234 }
            : observersPage( 1, 20 )
        ) );

        const response = await fetchSpeciesPage( 1 );

        expect( response.results ).toHaveLength( 20 );
        expect( response.total_results ).toBe( 1234 );
      } );

      it( "keeps paging while pages come back full, and stops after one that isn't", async ( ) => {
        inatjs.observations.observers.mockResolvedValueOnce( observersPage( 2, 20 ) );
        const fullPage = await fetchSpeciesPage( 2 );
        expect( fullPage.total_results ).toBeGreaterThan( 40 );

        inatjs.observations.observers.mockResolvedValueOnce( observersPage( 3, 5 ) );
        const lastPage = await fetchSpeciesPage( 3 );
        expect( lastPage.total_results ).toBe( 45 );
        // No extra request for the total after the first page
        expect( inatjs.observations.observers ).not.toHaveBeenCalledWith(
          expect.objectContaining( { per_page: 0 } ),
          expect.anything( ),
        );
      } );
    } );

    it( "shows species counts alongside observation counts when the API returns them", ( ) => {
      mockResults( [{
        observation_count: 22,
        species_count: 7,
        user: { id: 1, login: "carrieseltzer" },
      }] );
      renderUsers( );

      expect( screen.getByText( "22 Observations · 7 Species" ) ).toBeVisible( );
    } );
  } );

  describe( "identifiers tab", ( ) => {
    beforeEach( ( ) => {
      mockResults( mockIdentifiers );
    } );

    it( "lists identifiers with their identification counts", ( ) => {
      renderUsers( { tab: IDENTIFIERS_TAB } );

      expect( screen.getByText( "loarie" ) ).toBeVisible( );
      expect( screen.getByText( "9 Identifications" ) ).toBeVisible( );
      expect( screen.getByText( "tiwane" ) ).toBeVisible( );
    } );

    it( "queries identifiers, without an observers sort, with the search params", ( ) => {
      renderUsers( { tab: IDENTIFIERS_TAB } );

      const [queryKey, fetchUsers, params] = mockUseInfiniteScroll.mock.calls.at( -1 );
      expect( queryKey ).toBe( "exploreIdentifiers" );
      expect( fetchUsers ).toBe( fetchIdentifiers );
      expect( params.order_by ).toBeUndefined( );
      expect( params.taxon_id ).toBe( 12 );
      expect( params.place_id ).toBe( 1 );
    } );
  } );

  it( "passes the disabled flag through to the query", ( ) => {
    renderUsers( { enabled: false } );

    expect( mockUseInfiniteScroll.mock.calls.at( -1 )[3] )
      .toEqual( { enabled: false } );
  } );
} );
