import { screen, userEvent } from "@testing-library/react-native";
import IdentifyView from "components/Explore/IdentifyView";
import React from "react";
import { renderComponent } from "tests/helpers/render";

const mockObservations = [];
const mockFetchNextPage = jest.fn( );
const mockQueryState = {};
const defaultQueryState = {
  status: "success",
  hasNextPage: false,
  isFetchingNextPage: false,
};

jest.mock( "components/Explore/hooks/useInfiniteExploreScroll", ( ) => ( {
  __esModule: true,
  default: ( ) => ( {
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
jest.mock(
  "components/ObservationsFlashList/hooks/useTopSpeciesSuggestion",
  ( ) => ( {
    ...jest.requireActual( "components/ObservationsFlashList/hooks/useTopSpeciesSuggestion" ),
    __esModule: true,
    default: ( ) => undefined,
  } ),
);

const renderIdentifyView = ( { canFetch = true } = {} ) => renderComponent(
  <IdentifyView
    canFetch={canFetch}
    queryParams={{}}
    handleUpdateCount={jest.fn( )}
  />,
);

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
} );
