import { screen, userEvent, waitFor } from "@testing-library/react-native";
import scoreImage from "api/computerVision";
import { createIdentification, fetchSimilarSpecies } from "api/identifications";
import { markAsReviewed } from "api/observations";
import { searchTaxa } from "api/taxa";
import IdentifyView from "components/Explore/IdentifyView";
import React from "react";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import useCurrentUser from "sharedHooks/useCurrentUser";
import { renderComponent } from "tests/helpers/render";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => {
  const actual = jest.requireActual( "sharedHelpers/logger" );
  return {
    ...actual,
    log: {
      ...actual.log,
      extend: name => ( {
        ...actual.log.extend( name ),
        ...( name === "IdentifyView" && {
          infoWithExtra: ( ...args ) => mockInfoWithExtra( ...args ),
        } ),
      } ),
    },
  };
} );

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => null ),
} ) );
jest.mock( "api/identifications", ( ) => ( {
  createIdentification: jest.fn( ( ) => Promise.resolve( [] ) ),
  fetchSimilarSpecies: jest.fn( ),
} ) );
jest.mock( "api/taxa", ( ) => ( {
  ...jest.requireActual( "api/taxa" ),
  searchTaxa: jest.fn( ),
} ) );
jest.mock( "api/observations", ( ) => ( {
  ...jest.requireActual( "api/observations" ),
  markAsReviewed: jest.fn( ( ) => Promise.resolve( ) ),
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

  describe( "choosing the species", ( ) => {
    // colors.warningRed, as NativeWind writes it
    const warningRed = "rgba(155, 16, 16, 1)";
    const species = ( id, name, ancestorIds = [] ) => ( {
      id,
      name,
      preferred_common_name: name,
      rank: "species",
      rank_level: 10,
      ancestor_ids: [...ancestorIds, id],
    } );
    const cardinal = species( 9083, "Northern Cardinal", [9080] );
    const similar = [
      // Not a lookalike: it is a cardinal
      { count: 900, taxon: { ...species( 1, "Eastern Cardinal", [9080, 9083] ), rank_level: 5 } },
      { count: 361, taxon: species( 9081, "Pyrrhuloxia" ) },
      { count: 214, taxon: species( 9915, "Summer Tanager" ) },
      { count: 197, taxon: species( 199840, "House Finch" ) },
    ];
    // No photos, so nothing waits for one to load
    const observation = {
      id: 123, uuid: "cardinal", observation_photos: [], taxon: cardinal, user: { id: 2 },
    };

    beforeEach( ( ) => {
      jest.clearAllMocks( );
      useCurrentUser.mockReturnValue( { id: 1, login: "me" } );
      fetchSimilarSpecies.mockResolvedValue( { results: similar } );
      mockObservations.push( observation, { uuid: "after", observation_photos: [] } );
    } );

    afterEach( ( ) => {
      useCurrentUser.mockReturnValue( null );
    } );

    it( "offers the current species and its two most common lookalikes", async ( ) => {
      renderIdentifyView( );

      expect( await screen.findByText( "Northern Cardinal" ) ).toBeVisible( );
      expect( screen.getByText( "Pyrrhuloxia" ) ).toBeVisible( );
      expect( screen.getByText( "Summer Tanager" ) ).toBeVisible( );
      expect( screen.getAllByTestId( /^IdentifyView\.option\.\d+$/ ) ).toHaveLength( 3 );
      expect( screen.queryByText( "Agree" ) ).toBeNull( );
      expect( searchTaxa ).not.toHaveBeenCalled( );
    } );

    it( "tops up too few lookalikes from the genus, then the family", async ( ) => {
      fetchSimilarSpecies.mockResolvedValue( { results: [] } );
      const inGroup = {
        9080: [cardinal, species( 9082, "Vermilion Cardinal" )],
        71305: [cardinal, species( 9921, "Scarlet Tanager" )],
      };
      searchTaxa.mockImplementation( async ( { taxon_id: taxonId } ) => inGroup[taxonId] || [
        { id: 71305, rank: "family" },
        { id: 9080, rank: "genus" },
      ] );
      renderIdentifyView( );

      expect( await screen.findByText( "Vermilion Cardinal" ) ).toBeVisible( );
      expect( screen.getByText( "Scarlet Tanager" ) ).toBeVisible( );
      expect( screen.getAllByTestId( /^IdentifyView\.option\.\d+$/ ) ).toHaveLength( 3 );
    } );

    it( "agrees and moves on when the current species is chosen", async ( ) => {
      renderIdentifyView( );
      await userEvent.setup( ).press( await screen.findByText( "Northern Cardinal" ) );

      expect( createIdentification ).toHaveBeenCalledWith(
        { identification: { observation_id: "cardinal", taxon_id: 9083 } },
        expect.anything( ),
      );
      expect( screen.queryByText( "Northern Cardinal" ) ).toBeNull( );
    } );

    it( "turns a wrong species red and stays without agreeing", async ( ) => {
      renderIdentifyView( );
      await userEvent.setup( ).press( await screen.findByText( "Pyrrhuloxia" ) );

      expect( screen.getByTestId( "IdentifyView.option.9081" ) )
        .toHaveStyle( { backgroundColor: warningRed } );
      expect( screen.getByTestId( "IdentifyView.option.9083" ) )
        .not.toHaveStyle( { backgroundColor: warningRed } );
      expect( createIdentification ).not.toHaveBeenCalled( );
    } );

    it( "logs each button pressed with the options presented", async ( ) => {
      const user = userEvent.setup( );
      renderIdentifyView( );
      await user.press( await screen.findByText( "Pyrrhuloxia" ) );
      await user.press( screen.getByTestId( "IdentifyView.review" ) );

      expect( markAsReviewed ).toHaveBeenCalled( );
      const logged = mockInfoWithExtra.mock.calls;
      expect( logged.map( ( [message] ) => message ) )
        .toEqual( ["identify_action", "identify_action"] );
      expect( logged[0][1] ).toMatchObject( {
        observationId: 123,
        observationUuid: "cardinal",
        expectedTaxonId: 9083,
        button: "taxon",
        pressedTaxonId: 9081,
        isCorrect: false,
      } );
      expect( logged[0][1].options.map( ( { id } ) => id ).sort( ) )
        .toEqual( [9081, 9083, 9915] );
      expect( logged[1][1] ).toMatchObject( { observationId: 123, button: "reviewed" } );
    } );

    it( "never offers the current species alone while lookalikes load", async ( ) => {
      fetchSimilarSpecies.mockReturnValue( new Promise( ( ) => {} ) );
      renderIdentifyView( );

      expect( await screen.findByTestId( "IdentifyView.optionsLoading" ) ).toBeVisible( );
      expect( screen.queryByText( "Northern Cardinal" ) ).toBeNull( );
      expect( screen.getByTestId( "IdentifyView.next" ) ).toBeVisible( );
    } );

    it( "doesn't name a taxon broader than species", ( ) => {
      mockObservations[0] = {
        ...observation,
        taxon: {
          id: 9080, name: "Cardinalis", preferred_common_name: "Typical Cardinals", rank: "genus",
        },
      };
      renderIdentifyView( );

      expect( screen.getByTestId( "IdentifyView.next" ) ).toBeVisible( );
      expect( screen.queryByText( "Typical Cardinals" ) ).toBeNull( );
      expect( screen.queryByTestId( /IdentifyView\.option/ ) ).toBeNull( );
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

      // The suggestion's lookalikes load ahead too
      await waitFor( ( ) => expect( fetchSimilarSpecies )
        .toHaveBeenCalledWith( 9921, {}, expect.anything( ) ) );
      expect( scoreImage ).toHaveBeenCalledTimes( 1 );
      expect( scoreImage.mock.calls[0][0].image.uri ).toContain( "/photos/7/" );

      await userEvent.setup( ).press( screen.getByTestId( "IdentifyView.next" ) );

      // Hidden until the photo loads, but already there
      expect( screen.getByText( "Scarlet Tanager", { includeHiddenElements: true } ) )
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

      await waitFor( ( ) => expect( fetchSimilarSpecies )
        .toHaveBeenCalledWith( 9921, {}, expect.anything( ) ) );
      expect( scoreImage ).not.toHaveBeenCalled( );
    } );

    it( "just names the species of the user's own observation", ( ) => {
      useCurrentUser.mockReturnValue( { id: 2, login: "observer" } );
      renderIdentifyView( );

      expect( screen.getByText( "Northern Cardinal" ) ).toBeVisible( );
      expect( screen.queryByTestId( /IdentifyView\.option/ ) ).toBeNull( );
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
