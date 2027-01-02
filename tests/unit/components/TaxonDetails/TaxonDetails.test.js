import {
  NavigationContainer, useNavigation, useNavigationState, useRoute,
} from "@react-navigation/native";
import {
  fireEvent, render, screen, waitFor,
} from "@testing-library/react-native";
import TaxonDetails from "components/TaxonDetails/TaxonDetails";
import INatPaperProvider from "providers/INatPaperProvider";
import React from "react";
import { Dimensions, Linking, View } from "react-native";
import Photo from "realmModels/Photo";
import { useAuthenticatedQuery } from "sharedHooks";
import * as useCurrentUser from "sharedHooks/useCurrentUser";
import factory from "tests/factory";
import cachedImageUri from "tests/helpers/cachedImageUri";
import faker from "tests/helpers/faker";
// Mock inaturalistjs so we can make some fake responses
jest.mock( "inaturalistjs" );

const mockTaxon = factory( "RemoteTaxon", {
  name: faker.person.firstName( ),
  rank: "genus",
  rank_level: 27,
  preferred_common_name: faker.person.fullName( ),
  default_photo: {
    square_url: faker.image.url( ),
  },
  ancestors: [{
    id: faker.number.int( ),
    preferred_common_name: faker.person.fullName( ),
    name: faker.person.fullName( ),
    rank: "class",
  }],
  taxonPhotos: [{
    photo: factory( "RemotePhoto" ),
  }],
} );

// Not in the routes that the tests give, which end with the screen before or one like it
const thisScreen = { key: "this-screen", name: "TaxonDetails" };

jest.mock( "@react-navigation/native", ( ) => {
  const actualNav = jest.requireActual( "@react-navigation/native" );
  return {
    ...actualNav,
    useRoute: jest.fn( ),
    useNavigation: jest.fn( ),
    useNavigationState: jest.fn( selector => selector( { routes: [] } ) ),
  };
} );

const mockUser = factory( "LocalUser", {
  login: faker.internet.username( ),
  icon_url: faker.image.url( ),
} );

const exploreRoute = { name: "Explore" };
const myObsRoute = { name: "ObsList" };
const obsEditRoute = { name: "ObsEdit" };
const suggestionsRoute = { name: "Suggestions" };
const taxonDetailsRoute = { name: "TaxonDetails" };
const taxonSearchRoute = { name: "TaxonSearch" };
const obsDetailsRoute = {
  name: "ObsDetails",
  params: {
    uuid: faker.string.uuid( ),
  },
};
const aiCameraRoute = {
  name: "Camera",
  params: { camera: "AI" },
};

const renderTaxonDetails = ( ) => render(
  <INatPaperProvider>
    <NavigationContainer>
      <TaxonDetails />
    </NavigationContainer>
  </INatPaperProvider>,
);

jest.mock(
  "sharedHooks/useAuthenticatedQuery",
  ( ) => ( {
    __esModule: true,
    default: jest.fn( ( ) => ( {
      data: null,
      isLoading: false,
      isError: false,
    } ) ),
  } ),
);

jest.mock(
  "sharedHooks/useQuery",
  ( ) => ( {
    __esModule: true,
    default: jest.fn( ( ) => ( {
      data: null,
    } ) ),
  } ),
);

jest.mock( "sharedHooks/useCurrentUser", () => ( {
  __esModule: true,
  default: ( ) => null,
} ) );

describe( "TaxonDetails", ( ) => {
  beforeAll( ( ) => {
    jest.spyOn( useCurrentUser, "default" ).mockImplementation( ( ) => mockUser );
    jest.useFakeTimers( );
  } );

  beforeEach( ( ) => {
    useNavigation.mockReset( );
    useAuthenticatedQuery.mockImplementation( ( ) => ( {
      data: mockTaxon,
      isLoading: false,
      isError: false,
    } ) );
    useRoute.mockImplementation( ( ) => ( {
      ...thisScreen,
      params: { id: mockTaxon.id },
    } ) );
  } );

  it( "renders taxon photos from API response", async ( ) => {
    renderTaxonDetails( );
    expect( screen.getByTestId( `TaxonDetails.${mockTaxon.id}` ) ).toBeTruthy( );
    const photo
      = await screen.findByTestId( `TaxonDetails.photo.${mockTaxon.taxonPhotos[0].photo.id}` );
    expect( cachedImageUri( photo ) )
      .toStrictEqual( Photo.displayMediumPhoto( mockTaxon.taxonPhotos[0].photo.url ) );
  } );

  it( "shows the tree it was opened from while the taxon loads, and offline", ( ) => {
    const taxonTree = {
      taxon: { id: mockTaxon.id, name: "Amanita", rank: "genus" },
      ancestors: [{ id: 1, name: "Amanitaceae", rank: "family" }],
      rowPositions: {},
    };
    useRoute.mockImplementation( ( ) => ( {
      ...thisScreen, params: { id: mockTaxon.id, taxonTree },
    } ) );
    useAuthenticatedQuery.mockImplementation( ( ) => ( { isLoading: true } ) );
    const { unmount } = renderTaxonDetails( );
    expect( screen.getByText( "Amanitaceae" ) ).toBeVisible( );
    expect( screen.getByTestId( `TaxonomyTaxon.${mockTaxon.id}` ) ).toBeVisible( );
    unmount( );

    useAuthenticatedQuery.mockImplementation( ( ) => ( {
      isLoading: false,
      error: new Error( "Network request failed" ),
      refetch: jest.fn( ),
    } ) );
    renderTaxonDetails( );
    expect( screen.getByText( "Amanitaceae" ) ).toBeVisible( );
  } );

  it( "makes the map only once it's nearly scrolled to, and keeps it", ( ) => {
    useAuthenticatedQuery.mockImplementation( ( ) => ( {
      data: {
        ...mockTaxon,
        total_results: 3,
        total_bounds: {
          swlat: 30, swlng: -125, nelat: 50, nelng: -110,
        },
      },
      isLoading: false,
      isError: false,
    } ) );
    // Two screens down the page
    const { height } = Dimensions.get( "window" );
    const measureLayout = jest.spyOn( View.prototype, "measureLayout" )
      .mockImplementation( ( _relativeTo, onSuccess ) => onSuccess( 0, height * 2, 0, 390 ) );
    renderTaxonDetails( );
    const scrollTo = y => fireEvent.scroll(
      screen.getByTestId( `TaxonDetails.${mockTaxon.id}` ),
      { nativeEvent: { contentOffset: { x: 0, y } } },
    );

    fireEvent( screen.getByTestId( "TaxonMapPreview" ), "layout" );
    scrollTo( height * 0.7 );
    expect( screen.getByText( "EXPAND MAP" ) ).toBeVisible( );
    expect( screen.getByTestId( "TaxonMapPreview.space" ) ).toBeVisible( );
    expect( screen.queryByTestId( "Map.MapView" ) ).toBeNull( );

    scrollTo( height * 0.8 );
    expect( screen.getByTestId( "Map.MapView" ) ).toBeVisible( );
    expect( screen.queryByTestId( "TaxonMapPreview.space" ) ).toBeNull( );

    scrollTo( 0 );
    expect( screen.getByTestId( "Map.MapView" ) ).toBeVisible( );
    measureLayout.mockRestore( );
  } );

  it( "makes the map without a scroll when the page starts with it nearly on screen", ( ) => {
    useAuthenticatedQuery.mockImplementation( ( ) => ( {
      data: {
        ...mockTaxon,
        total_results: 3,
        total_bounds: {
          swlat: 30, swlng: -125, nelat: 50, nelng: -110,
        },
      },
      isLoading: false,
      isError: false,
    } ) );
    const measureLayout = jest.spyOn( View.prototype, "measureLayout" )
      .mockImplementation( ( _relativeTo, onSuccess ) => onSuccess( 0, 500, 0, 390 ) );
    renderTaxonDetails( );
    expect( screen.queryByTestId( "Map.MapView" ) ).toBeNull( );
    fireEvent( screen.getByTestId( "TaxonMapPreview" ), "layout" );
    expect( screen.getByTestId( "Map.MapView" ) ).toBeVisible( );
    measureLayout.mockRestore( );
  } );

  it( "opens the compare screen from the menu", async ( ) => {
    const push = jest.fn( );
    useNavigation.mockImplementation( ( ) => ( { canGoBack: jest.fn( ), push } ) );
    renderTaxonDetails( );
    fireEvent.press( screen.getByTestId( "KebabMenu.Button" ) );
    fireEvent.press( await screen.findByTestId( "MenuItem.CompareTaxa" ) );
    expect( push ).toHaveBeenCalledWith(
      "CompareTaxa",
      expect.objectContaining( { taxonIds: [mockTaxon.id] } ),
    );
  } );

  it( "mounts only the photos next to the visible one", async ( ) => {
    const taxonPhotos = Array.from( { length: 10 }, ( ) => ( {
      photo: factory( "RemotePhoto" ),
    } ) );
    useAuthenticatedQuery.mockImplementation( ( ) => ( {
      data: { ...mockTaxon, taxonPhotos },
      isLoading: false,
      isError: false,
    } ) );
    renderTaxonDetails( );
    await screen.findByTestId( `TaxonDetails.photo.${taxonPhotos[0].photo.id}` );
    expect( screen.getAllByTestId( /^TaxonDetails\.photo\./ ).length ).toBeLessThanOrEqual( 2 );
  } );

  // fails because of image carousel
  // test( "should not have accessibility errors", ( ) => {
  //   const taxonDetails = <TaxonDetails />;
  //   expect( taxonDetails ).toBeAccessible( );
  // } );

  it( "does not show sticky select taxon button on default screen", ( ) => {
    renderTaxonDetails( );
    const selectTaxonButton = screen.queryByText( /SELECT THIS TAXON/ );
    expect( selectTaxonButton ).toBeFalsy( );
  } );

  describe( "select button", ( ) => {
    beforeAll( ( ) => {
      useRoute.mockImplementation( ( ) => ( {
        ...thisScreen,
        params: { id: mockTaxon.id },
      } ) );
      jest.useFakeTimers( );
    } );

    function expectSelectButtonForPath( path ) {
      useNavigationState.mockImplementation( selector => selector( { routes: path } ) );
      renderTaxonDetails( );
      expect( screen.getByText( /SELECT THIS TAXON/ ) ).toBeTruthy( );
    }

    function expectNoSelectButtonForPath( path ) {
      useNavigationState.mockImplementation( selector => selector( { routes: path } ) );
      renderTaxonDetails( );
      expect( screen.queryByText( /SELECT THIS TAXON/ ) ).toBeFalsy( );
    }

    describe( "should appear", ( ) => {
      test( "from Explore via ObsDetails via Suggestions", ( ) => {
        expectSelectButtonForPath( [exploreRoute, obsDetailsRoute, suggestionsRoute] );
      } );

      test( "from Explore via ObsDetails via Suggestions via taxonomy", ( ) => {
        expectSelectButtonForPath( [
          exploreRoute,
          obsDetailsRoute,
          suggestionsRoute,
          taxonDetailsRoute,
        ] );
      } );

      test( "from MyObs via ObsDetails via Suggestions", ( ) => {
        expectSelectButtonForPath( [myObsRoute, obsDetailsRoute, suggestionsRoute] );
      } );

      test( "from ObsEdit via Suggestions", ( ) => {
        expectSelectButtonForPath( [obsEditRoute, suggestionsRoute] );
      } );

      test( "from ObsEdit via Suggestions via taxonomy", ( ) => {
        expectSelectButtonForPath( [obsEditRoute, suggestionsRoute, taxonDetailsRoute] );
      } );

      test( "from ObsEdit via TaxonSearch", ( ) => {
        expectSelectButtonForPath( [obsEditRoute, taxonSearchRoute] );
      } );

      test( "from ObsEdit via TaxonSearch via taxonomy", ( ) => {
        expectSelectButtonForPath( [obsEditRoute, taxonSearchRoute, taxonDetailsRoute] );
      } );

      describe( "when logged out", ( ) => {
        test( "from Explore via ObsDetails via Suggestions", ( ) => {
          expectSelectButtonForPath( [exploreRoute, obsDetailsRoute, suggestionsRoute] );
        } );

        test( "from ObsEdit via Suggestions", ( ) => {
          expectSelectButtonForPath( [obsEditRoute, suggestionsRoute] );
        } );

        test( "from ObsEdit via Suggestions via taxonomy", ( ) => {
          expectSelectButtonForPath( [obsEditRoute, suggestionsRoute, taxonDetailsRoute] );
        } );
      } );
    } );

    describe( "should not appear", ( ) => {
      test( "from Explore", ( ) => {
        expectNoSelectButtonForPath( [exploreRoute] );
      } );

      test( "from Explore via taxonomy", ( ) => {
        expectNoSelectButtonForPath( [exploreRoute, taxonDetailsRoute] );
      } );

      test( "from Explore via ObsDetails", ( ) => {
        expectNoSelectButtonForPath( [exploreRoute, obsDetailsRoute] );
      } );

      test( "from MyObs via ObsDetails", ( ) => {
        expectNoSelectButtonForPath( [myObsRoute, obsDetailsRoute] );
      } );

      // I.e. when the user taps the info button next to the TaxonResult at
      // the top of the AICamera. We don't want them to land on ObsEdit from
      // AI Camera with no photo
      test( "from AICamera", ( ) => {
        expectNoSelectButtonForPath( [aiCameraRoute] );
      } );
    } );
  } );

  describe( "for taxon with Wikipedia content", ( ) => {
    const mockTaxonWithWikipedia = factory( "RemoteTaxon", {
      wikipedia_summary: faker.lorem.paragraph( ),
      wikipedia_url: faker.internet.url( ),
    } );

    beforeEach( ( ) => {
      useAuthenticatedQuery.mockImplementation( ( ) => ( {
        data: mockTaxonWithWikipedia,
        isLoading: false,
        isError: false,
      } ) );
      useRoute.mockImplementation( ( ) => ( {
        ...thisScreen,
        params: { id: mockTaxonWithWikipedia.id },
      } ) );
    } );

    it( "renders Wikipedia content form API response", async ( ) => {
      renderTaxonDetails( );
      expect( await screen.findByText( mockTaxonWithWikipedia.wikipedia_summary ) ).toBeTruthy( );
    } );

    it( "navigates to Wikipedia on button press", async ( ) => {
      renderTaxonDetails( );
      fireEvent.press( screen.getByTestId( "TaxonDetails.wikipedia" ) );
      await waitFor( ( ) => {
        expect( Linking.openURL ).toHaveBeenCalledTimes( 1 );
      } );
      expect( Linking.openURL ).toHaveBeenCalledWith( mockTaxonWithWikipedia.wikipedia_url );
    } );
  } );
} );
