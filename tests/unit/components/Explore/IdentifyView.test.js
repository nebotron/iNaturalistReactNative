import {
  act, fireEvent, screen, userEvent, waitFor,
} from "@testing-library/react-native";
import scoreImage from "api/computerVision";
import { createIdentification } from "api/identifications";
import { markAsReviewed } from "api/observations";
import IdentifyView from "components/Explore/IdentifyView";
import React from "react";
import { NativeModules } from "react-native";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import useCurrentUser from "sharedHooks/useCurrentUser";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => null ),
} ) );
jest.mock( "api/identifications", ( ) => ( {
  createIdentification: jest.fn( ( ) => Promise.resolve( [] ) ),
} ) );
jest.mock( "api/observations", ( ) => ( {
  ...jest.requireActual( "api/observations" ),
  markAsReviewed: jest.fn( ( ) => Promise.resolve( ) ),
} ) );

let mockPressTab;
jest.mock( "sharedHooks/useActiveTabPress", ( ) => ( {
  __esModule: true,
  default: onPress => { mockPressTab = onPress; },
} ) );

const mockObservations = [];
const mockFetchNextPage = jest.fn( );
const mockQueryState = {};
const mockUseInfiniteExploreScroll = jest.fn( );
const defaultQueryState = {
  status: "success",
  hasNextPage: false,
  isFetchingNextPage: false,
};

jest.mock( "components/Explore/hooks/useInfiniteExploreScroll", ( ) => ( {
  __esModule: true,
  default: args => mockUseInfiniteExploreScroll( args ) || ( {
    observations: mockObservations,
    totalResults: mockObservations.length,
    fetchNextPage: mockFetchNextPage,
    ...mockQueryState,
  } ),
} ) );

// Subject detection and CV scoring hit native modules / the network and aren't
// what these tests are about.
jest.mock( "sharedHelpers/useSubjectDetectionForUri", ( ) => ( {
  __esModule: true,
  // null means detection hasn't resolved, so the photo isn't auto-framed
  default: ( ) => null,
  preloadSubjectDetectionForUri: jest.fn( ),
} ) );
jest.mock( "components/Suggestions/helpers/flattenUploadParams", ( ) => ( {
  __esModule: true,
  default: jest.fn( uri => Promise.resolve( { image: { uri } } ) ),
} ) );
// Counts how often each button is drawn
const mockDrawn = jest.fn( );
function mockCounted( actual ) {
  const { createElement } = jest.requireActual( "react" );
  return {
    ...actual,
    __esModule: true,
    default: props => {
      mockDrawn( props.testID );
      return createElement( actual.default, props );
    },
  };
}
jest.mock( "components/SharedComponents/Buttons/Button", ( ) => (
  mockCounted( jest.requireActual( "components/SharedComponents/Buttons/Button" ) )
) );
jest.mock( "components/SharedComponents/Buttons/INatIconButton", ( ) => (
  mockCounted( jest.requireActual( "components/SharedComponents/Buttons/INatIconButton" ) )
) );
jest.mock( "components/MediaViewer/FineSlider", ( ) => ( {
  __esModule: true,
  default: ( { accessibilityLabel } ) => {
    mockDrawn( accessibilityLabel );
    return null;
  },
} ) );
jest.mock( "api/computerVision", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

const QUERY_PARAMS = {};

const identifyView = ( {
  canFetch = true,
  sortBy = OBSERVATIONS_SORT.DATE_UPLOADED_NEWEST,
  subjectDistances = new Map( ),
} = {} ) => (
  <IdentifyView
    canFetch={canFetch}
    queryParams={QUERY_PARAMS}
    handleUpdateCount={jest.fn( )}
    sortBy={sortBy}
    subjectDistances={subjectDistances}
  />
);
const renderIdentifyView = options => renderComponent( identifyView( options ) );

describe( "IdentifyView", ( ) => {
  beforeEach( ( ) => {
    mockObservations.length = 0;
    mockFetchNextPage.mockClear( );
    Object.assign( mockQueryState, defaultQueryState );
  } );

  it( "shows the photo count for an observation with photos", ( ) => {
    mockObservations.push( {
      uuid: "with-photos",
      observation_photos: [
        { photo: { url: "https://inaturalist.org/photos/1/square.jpg" } },
        { photo: { url: "https://inaturalist.org/photos/2/square.jpg" } },
      ],
    } );
    renderIdentifyView( );

    expect( screen.getByText( "1/2" ) ).toBeVisible( );
    expect( screen.queryByTestId( "IdentifyView.noEvidence" ) ).toBeNull( );
  } );

  it( "downloads the photos of the next five observations ahead", ( ) => {
    const original = NativeModules.FasterImageViewManager;
    const prefetchData = jest.fn( ( ) => Promise.resolve( true ) );
    NativeModules.FasterImageViewManager = { ...original, prefetchData };
    for ( let i = 0; i < 9; i += 1 ) {
      mockObservations.push( {
        uuid: `ahead-${i}`,
        observation_photos: [
          { photo: { url: `https://inaturalist.org/photos/${i}/square.jpg` } },
        ],
      } );
    }
    renderIdentifyView( );

    const originals = ids => ids.map( i => `https://inaturalist.org/photos/${i}/original.jpg` );
    expect( prefetchData.mock.calls ).toEqual( [
      // The one on screen downloads itself
      [originals( [1, 2, 3, 4, 5] ), "identifyNext"],
    ] );
    NativeModules.FasterImageViewManager = original;
  } );

  it( "downloads an observation's next photo ahead once it's stayed on or paged", async ( ) => {
    jest.useFakeTimers( );
    const original = NativeModules.FasterImageViewManager;
    const prefetchData = jest.fn( ( ) => Promise.resolve( true ) );
    NativeModules.FasterImageViewManager = { ...original, prefetchData };
    const withPhotos = ( uuid, ids ) => ( {
      uuid,
      observation_photos: ids.map( id => (
        { photo: { url: `https://inaturalist.org/photos/${id}/square.jpg` } }
      ) ),
    } );
    mockObservations.push( withPhotos( "first", [1, 2, 3, 4] ), withPhotos( "second", [5, 6, 7] ) );
    const ahead = ( ) => {
      const ids = prefetchData.mock.calls
        .filter( ( [, caller] ) => caller === "identifyCurrent" )
        .map( ( [urls] ) => urls.map( url => Number( url.match( /photos\/(\d+)/ )[1] ) ) );
      prefetchData.mockClear( );
      return ids;
    };
    const user = userEvent.setup( { advanceTimers: jest.advanceTimersByTime } );
    renderIdentifyView( );
    act( ( ) => jest.advanceTimersByTime( 3900 ) );
    expect( ahead( ) ).toEqual( [] );
    act( ( ) => jest.advanceTimersByTime( 200 ) );
    expect( ahead( ) ).toEqual( [[2]] );
    await user.press( screen.getByTestId( "IdentifyView.nextPhoto" ) );
    expect( ahead( ) ).toEqual( [[3]] );

    // From the second photo here to the first of the next observation, without
    // trying the next one's third photo on the way
    await user.press( screen.getByTestId( "IdentifyView.next" ) );
    expect( screen.getByText( "1/3" ) ).toBeVisible( );
    expect( ahead( ) ).toEqual( [] );
    await user.press( screen.getByTestId( "IdentifyView.nextPhoto" ) );
    expect( ahead( ) ).toEqual( [[7]] );

    // Nothing is left to download once the observation is passed
    await user.press( screen.getByTestId( "IdentifyView.next" ) );
    act( ( ) => jest.advanceTimersByTime( 5000 ) );
    expect( ahead( ) ).toEqual( [] );
    jest.useRealTimers( );
    NativeModules.FasterImageViewManager = original;
  } );

  describe( "the species under a photo", ( ) => {
    const photos = id => [{ photo: { url: `https://inaturalist.org/photos/${id}/square.jpg` } }];
    const taxon = ( id, name ) => ( {
      id, name, preferred_common_name: name, rank: "species", rank_level: 10, ancestor_ids: [id],
    } );
    const hidden = { includeHiddenElements: true };
    const loadPhoto = ( ) => {
      // The native view drawing the photo
      const native = screen.root.findAll( node => (
        typeof node.type === "string" && typeof node.props.onSuccess === "function"
      ) )[0];
      fireEvent( native, "success", { nativeEvent: { width: 100, height: 100 } } );
      act( ( ) => jest.advanceTimersByTime( 100 ) );
    };

    beforeEach( ( ) => jest.useFakeTimers( ) );
    afterEach( ( ) => jest.useRealTimers( ) );

    it( "waits for each photo, without drawing the rest of the screen again", ( ) => {
      // Read each time IdentifyView is drawn
      const drawn = jest.fn( );
      const withUser = obs => ( {
        ...obs,
        get user( ) {
          drawn( );
          return { id: 2 };
        },
      } );
      mockObservations.push(
        withUser( { uuid: "a", observation_photos: photos( 1 ), taxon: taxon( 11, "Robin" ) } ),
        { uuid: "b", observation_photos: photos( 2 ), taxon: taxon( 12, "Wren" ) },
      );
      renderIdentifyView( );
      expect( screen.getByText( "Robin", hidden ) ).toBeOnTheScreen( );
      expect( screen.queryByText( "Robin" ) ).toBeNull( );
      expect( drawn ).toHaveBeenCalled( );
      drawn.mockClear( );

      loadPhoto( );
      expect( screen.getByText( "Robin" ) ).toBeVisible( );
      expect( drawn ).not.toHaveBeenCalled( );

      fireEvent.press( screen.getByTestId( "IdentifyView.next" ) );
      expect( screen.getByText( "Wren", hidden ) ).toBeOnTheScreen( );
      expect( screen.queryByText( "Wren" ) ).toBeNull( );
      loadPhoto( );
      expect( screen.getByText( "Wren" ) ).toBeVisible( );
    } );
  } );

  it( "plays the sound of an observation with no photos", ( ) => {
    mockObservations.push( {
      uuid: "sound-only",
      observation_photos: [],
      observation_sounds: [
        { sound: { file_url: "https://inaturalist.org/sounds/1.wav" } },
      ],
    } );
    renderIdentifyView( );

    // The sound counts as the one piece of media, and it's playable...
    expect( screen.getByText( "1/1" ) ).toBeVisible( );
    expect( screen.getByLabelText( "Play" ) ).toBeVisible( );
    // ...so this is not treated as an observation with no evidence.
    expect( screen.queryByTestId( "IdentifyView.noEvidence" ) ).toBeNull( );
  } );

  it( "marks an observation with no photos and no sounds as having no evidence", ( ) => {
    mockObservations.push( {
      uuid: "no-evidence",
      observation_photos: [],
      observation_sounds: [],
    } );
    renderIdentifyView( );

    expect( screen.getByTestId( "IdentifyView.noEvidence" ) ).toBeVisible( );
    // Previously this read "1/0" with a spinner that never resolved
    expect( screen.getByText( "0/0" ) ).toBeVisible( );
  } );

  it( "says there are no results once the search comes back empty", ( ) => {
    renderIdentifyView( );

    expect( screen.getByText( "No results found" ) ).toBeVisible( );
  } );

  it( "waits rather than saying there are no results before it can search", ( ) => {
    // e.g. still finding the location for a Nearby search: the query is
    // disabled, so it isn't loading and has no results
    Object.assign( mockQueryState, { status: "pending" } );
    renderIdentifyView( { canFetch: false } );

    expect( screen.getByTestId( "IdentifyView.loading" ) ).toBeVisible( );
    expect( screen.queryByText( "No results found" ) ).toBeNull( );
  } );

  it( "waits for the next page after going past the ones loaded", async ( ) => {
    mockObservations.push( { uuid: "only-one", observation_photos: [] } );
    Object.assign( mockQueryState, { hasNextPage: true, isFetchingNextPage: true } );
    renderIdentifyView( );

    await userEvent.setup( ).press( screen.getByTestId( "IdentifyView.next" ) );

    expect( screen.getByTestId( "IdentifyView.loading" ) ).toBeVisible( );
    expect( screen.queryByText( "No results found" ) ).toBeNull( );
    // A page is already loading: asking again would cancel and restart it
    expect( mockFetchNextPage ).not.toHaveBeenCalled( );
  } );

  it( "loads the next page near the end when none is loading", ( ) => {
    mockObservations.push( { uuid: "only-one", observation_photos: [] } );
    Object.assign( mockQueryState, { hasNextPage: true } );
    renderIdentifyView( );

    expect( mockFetchNextPage ).toHaveBeenCalledTimes( 1 );
  } );

  describe( "pressing the Explore tab again", ( ) => {
    const lastReloadCount = ( ) => mockUseInfiniteExploreScroll.mock.calls.at( -1 )[0].reloadCount;

    it( "reloads and goes back to the first observation", async ( ) => {
      mockObservations.push(
        { uuid: "first", observation_photos: [], taxon: { id: 1, name: "Aves", rank: "class" } },
        { uuid: "second", observation_photos: [] },
      );
      renderIdentifyView( );
      await userEvent.setup( ).press( screen.getByTestId( "IdentifyView.next" ) );
      expect( screen.queryByText( /Aves/ ) ).toBeNull( );
      const before = lastReloadCount( );

      act( ( ) => mockPressTab( ) );

      expect( lastReloadCount( ) ).toBe( before + 1 );
      expect( screen.getByText( /Aves/ ) ).toBeVisible( );
    } );

    it( "doesn't start over while the first page is loading", ( ) => {
      Object.assign( mockQueryState, { status: "pending" } );
      renderIdentifyView( );
      const before = lastReloadCount( );

      act( ( ) => mockPressTab( ) );

      expect( lastReloadCount( ) ).toBe( before );
    } );
  } );

  describe( "agreeing", ( ) => {
    const species = ( id, name, ancestorIds = [] ) => ( {
      id,
      name,
      preferred_common_name: name,
      rank: "species",
      rank_level: 10,
      ancestor_ids: [...ancestorIds, id],
    } );
    const cardinal = species( 9083, "Northern Cardinal", [9080] );
    // No photos, so nothing waits for one to load
    const observation = {
      id: 123, uuid: "cardinal", observation_photos: [], taxon: cardinal, user: { id: 2 },
    };

    beforeEach( ( ) => {
      jest.clearAllMocks( );
      useCurrentUser.mockReturnValue( { id: 1, login: "me" } );
      mockObservations.push( observation, { uuid: "after", observation_photos: [] } );
    } );

    afterEach( ( ) => {
      useCurrentUser.mockReturnValue( null );
    } );

    it( "agrees with the species shown and moves on", async ( ) => {
      renderIdentifyView( );
      expect( screen.getByText( "Northern Cardinal" ) ).toBeVisible( );
      await userEvent.setup( ).press( screen.getByTestId( "IdentifyView.agree" ) );

      expect( createIdentification ).toHaveBeenCalledWith(
        { identification: { observation_id: "cardinal", taxon_id: 9083 } },
        expect.anything( ),
      );
      expect( screen.queryByText( "Northern Cardinal" ) ).toBeNull( );
    } );

    it( "moves on with each button, marking reviewed only for Review", async ( ) => {
      const user = userEvent.setup( );
      mockObservations.push( { uuid: "last", observation_photos: [] } );
      renderIdentifyView( );
      await user.press( screen.getByTestId( "IdentifyView.agree" ) );
      await user.press( screen.getByTestId( "IdentifyView.review" ) );
      await user.press( screen.getByTestId( "IdentifyView.next" ) );

      expect( markAsReviewed ).toHaveBeenCalledTimes( 1 );
    } );

    it( "sends the observation on screen, and draws no button again for the next", async ( ) => {
      const withPhoto = ( id, taxon ) => ( {
        uuid: `obs-${id}`,
        observation_photos: [{ photo: { url: `https://inaturalist.org/photos/${id}/square.jpg` } }],
        taxon,
        user: { id: 2 },
      } );
      mockObservations.length = 0;
      mockObservations.push(
        withPhoto( 1, cardinal ),
        withPhoto( 2, species( 5, "Wren" ) ),
        withPhoto( 3, species( 6, "Robin" ) ),
        withPhoto( 4, { ...species( 7, "Thrushes" ), rank: "family", rank_level: 30 } ),
      );
      renderIdentifyView( );
      await act( async ( ) => undefined );
      expect( mockDrawn ).toHaveBeenCalledWith( "IdentifyView.agree" );
      expect( mockDrawn ).toHaveBeenCalledWith( "Adjust zoom" );

      mockDrawn.mockClear( );
      fireEvent.press( screen.getByTestId( "IdentifyView.agree" ) );
      await act( async ( ) => undefined );
      fireEvent.press( screen.getByTestId( "IdentifyView.review" ) );
      await act( async ( ) => undefined );
      expect( createIdentification.mock.calls.map( ( [params] ) => params ) ).toEqual( [
        { identification: { observation_id: "obs-1", taxon_id: 9083 } },
      ] );
      expect( markAsReviewed.mock.calls.map( ( [params] ) => params ) ).toEqual( [
        { uuid: "obs-2" },
      ] );
      expect( mockDrawn ).not.toHaveBeenCalled( );

      // The next can't be agreed with, which the buttons show
      fireEvent.press( screen.getByTestId( "IdentifyView.next" ) );
      await act( async ( ) => undefined );
      expect( screen.getByTestId( "IdentifyView.agree" ) ).toBeDisabled( );
      expect( mockDrawn ).toHaveBeenCalledWith( "IdentifyView.agree" );
      expect( mockDrawn ).not.toHaveBeenCalledWith( "Adjust zoom" );
    } );

    it( "can't agree when signed out", ( ) => {
      useCurrentUser.mockReturnValue( null );
      renderIdentifyView( );

      expect( screen.getByTestId( "IdentifyView.agree" ) ).toBeDisabled( );
    } );

    it( "names but can't agree with a taxon broader than species", ( ) => {
      mockObservations[0] = {
        ...observation,
        taxon: {
          id: 9080, name: "Cardinalis", preferred_common_name: "Typical Cardinals", rank: "genus",
        },
      };
      renderIdentifyView( );

      expect( screen.getByTestId( "IdentifyView.next" ) ).toBeVisible( );
      expect( screen.getByText( "Typical Cardinals" ) ).toBeVisible( );
      expect( screen.getByTestId( "IdentifyView.agree" ) ).toBeDisabled( );
    } );

    it( "scores the next observation ahead when it has no species", async ( ) => {
      scoreImage.mockResolvedValue( {
        results: [{ combined_score: 95, taxon: species( 9921, "Scarlet Tanager", [9900] ) }],
      } );
      mockObservations[1] = {
        uuid: "tanager",
        observation_photos: [{ photo: { url: "https://inaturalist.org/photos/7/square.jpg" } }],
        taxon: { id: 9900, name: "Piranga", rank: "genus" },
        user: { id: 2 },
      };
      renderIdentifyView( );

      await waitFor( ( ) => expect( scoreImage ).toHaveBeenCalledTimes( 1 ) );
      expect( scoreImage.mock.calls[0][0].image.uri ).toContain( "/photos/7/" );

      await userEvent.setup( ).press( screen.getByTestId( "IdentifyView.next" ) );

      // Hidden until the photo loads, but already there
      expect( await screen.findByText( "Scarlet Tanager", { includeHiddenElements: true } ) )
        .toBeOnTheScreen( );
      expect( scoreImage ).toHaveBeenCalledTimes( 1 );
    } );

    it( "doesn't score the next observation when it has a species", async ( ) => {
      mockObservations[1] = {
        uuid: "tanager",
        observation_photos: [{ photo: { url: "https://inaturalist.org/photos/8/square.jpg" } }],
        taxon: species( 9921, "Scarlet Tanager" ),
        user: { id: 2 },
      };
      renderIdentifyView( );

      // Moving on gives any scoring time to have started
      await userEvent.setup( ).press( screen.getByTestId( "IdentifyView.next" ) );
      expect( screen.getByText( "Scarlet Tanager", { includeHiddenElements: true } ) )
        .toBeOnTheScreen( );
      expect( scoreImage ).not.toHaveBeenCalled( );
    } );

    it( "names the species but can't agree on the user's own observation", ( ) => {
      useCurrentUser.mockReturnValue( { id: 2, login: "observer" } );
      renderIdentifyView( );

      expect( screen.getByText( "Northern Cardinal" ) ).toBeVisible( );
      expect( screen.getByTestId( "IdentifyView.agree" ) ).toBeDisabled( );
    } );
  } );

  describe( "sorted on device", ( ) => {
    const obs = ( uuid, taxon ) => ( { uuid, taxon, observation_photos: [] } );
    const FOX = {
      id: 42, name: "Vulpes vulpes", rank: "species", ancestor_ids: [1, 42],
    };
    const BEAR = {
      id: 41, name: "Ursus arctos", rank: "species", ancestor_ids: [1, 41],
    };
    const options = { sortBy: OBSERVATIONS_SORT.SUBJECT_DISTANCE_NEAREST };

    it( "loads the results to sort before showing any", ( ) => {
      mockObservations.push( obs( "fox", FOX ) );
      Object.assign( mockQueryState, { hasNextPage: true } );
      renderIdentifyView( options );

      expect( screen.getByTestId( "IdentifyView.loading" ) ).toBeVisible( );
      expect( mockFetchNextPage ).toHaveBeenCalledTimes( 1 );
      expect( mockUseInfiniteExploreScroll.mock.calls.at( -1 )[0].params.per_page ).toBe( 200 );
    } );

    it( "keeps the observation on screen when distances turn up later", ( ) => {
      mockObservations.push( obs( "fox", FOX ), obs( "bear", BEAR ) );
      const sortBy = OBSERVATIONS_SORT.SUBJECT_DISTANCE_NEAREST;
      renderIdentifyView( { sortBy, subjectDistances: new Map( [["bear", 2]] ) } );
      expect( screen.getByText( /Ursus arctos/ ) ).toBeVisible( );

      renderComponent( identifyView( {
        sortBy,
        subjectDistances: new Map( [["bear", 2], ["fox", 1]] ),
      } ), screen.rerender );
      expect( screen.getByText( /Ursus arctos/ ) ).toBeVisible( );
    } );
  } );
} );
