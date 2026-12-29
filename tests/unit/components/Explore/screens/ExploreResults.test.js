import { refresh, useNetInfo } from "@react-native-community/netinfo";
import {
  act, screen, userEvent, waitFor,
} from "@testing-library/react-native";
import {
  IDENTIFIERS_TAB, LIFELIST_TAB, OBSERVATIONS_TAB, OBSERVERS_TAB, SPECIES_TAB,
} from "appConstants/tabs";
import ExploreResults from "components/Explore/screens/ExploreResults";
import initI18next from "i18n/initI18next";
import {
  EXPLORE_ACTION,
  EXPLORE_PLACE_MODE,
  initialExploreState,
} from "providers/ExploreContext";
import React from "react";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import { SPECIES_SORT } from "sharedHelpers/speciesSort";
import { renderComponent } from "tests/helpers/render";

jest.mock( "@react-navigation/native", ( ) => {
  const actualNav = jest.requireActual( "@react-navigation/native" );
  return {
    ...actualNav,
    useFocusEffect: cb => jest.requireActual( "react" ).useEffect( cb, [] ),
    useRoute: ( ) => ( { params: {} } ),
  };
} );

jest.mock( "providers/ExploreContext", ( ) => {
  const actual = jest.requireActual( "providers/ExploreContext" );
  return { ...actual, useExplore: jest.fn( ) };
} );
const { useExplore } = require( "providers/ExploreContext" );

let mockHasPermissions;
let mockHasBlockedPermissions;
const mockDispatch = jest.fn( );
const mockRequestPermissions = jest.fn( );
jest.mock( "api/places", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => Promise.resolve( {
    id: 1,
    bounding_box_geojson: {
      coordinates: [[[-10, 40], [10, 40], [10, 60], [-10, 60], [-10, 40]]],
    },
  } ) ),
} ) );

jest.mock( "sharedHooks/useLocationPermission", ( ) => ( {
  __esModule: true,
  default: ( ) => ( {
    hasPermissions: mockHasPermissions,
    hasBlockedPermissions: mockHasBlockedPermissions,
    renderPermissionsGate: ( ) => null,
    requestPermissions: mockRequestPermissions,
  } ),
} ) );

jest.mock( "sharedHelpers/fetchCoarseUserLocation", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );
const fetchCoarseUserLocation = require( "sharedHelpers/fetchCoarseUserLocation" ).default;

const mockUseInfiniteExploreScroll = jest.fn( );
jest.mock( "components/Explore/hooks/useInfiniteExploreScroll", ( ) => ( {
  __esModule: true,
  default: args => mockUseInfiniteExploreScroll( args ),
} ) );

let mockPressTab;
jest.mock( "sharedHooks/useActiveTabPress", ( ) => ( {
  __esModule: true,
  default: onPress => { mockPressTab = onPress; },
} ) );

const mockUseSpeciesCount = jest.fn( );
jest.mock( "sharedHooks/useSpeciesCount", ( ) => ( {
  __esModule: true,
  default: ( ...args ) => mockUseSpeciesCount( ...args ),
} ) );

const mockExploreSpeciesView = jest.fn( ( ) => null );
jest.mock( "components/Explore/screens/ExploreSpeciesView", ( ) => ( {
  __esModule: true,
  default: props => mockExploreSpeciesView( props ),
} ) );

const mockExploreUsersView = jest.fn( ( ) => null );
jest.mock( "components/Explore/screens/ExploreUsersView", ( ) => ( {
  __esModule: true,
  default: props => mockExploreUsersView( props ),
} ) );

const lastUsersViewTab = ( ) => mockExploreUsersView.mock.calls.at( -1 )?.[0]?.tab;

let mockLayout = "map";
const mockWriteLayoutToStorage = jest.fn( );
jest.mock( "sharedHooks/useStoredLayout", ( ) => ( {
  __esModule: true,
  default: ( ) => ( {
    layout: mockLayout,
    writeLayoutToStorage: mockWriteLayoutToStorage,
  } ),
} ) );

const mockState = location => ( {
  ...initialExploreState,
  location,
} );

const lastScrollArgs = ( ) => mockUseInfiniteExploreScroll.mock.calls.at( -1 )[0];

beforeAll( async ( ) => {
  await initI18next( );
} );

beforeEach( ( ) => {
  mockHasPermissions = undefined;
  mockHasBlockedPermissions = false;
  mockLayout = "map";
  mockWriteLayoutToStorage.mockClear( );
  mockDispatch.mockClear( );
  mockRequestPermissions.mockClear( );
  mockExploreSpeciesView.mockClear( );
  mockExploreUsersView.mockClear( );
  fetchCoarseUserLocation.mockReset( );
  mockUseInfiniteExploreScroll.mockReset( );
  mockUseInfiniteExploreScroll.mockReturnValue( {
    fetchNextPage: jest.fn( ),
    isFetchingNextPage: false,
    handlePullToRefresh: jest.fn( ),
    observations: [],
    totalResults: 0,
  } );
  mockUseSpeciesCount.mockReset( );
  mockUseSpeciesCount.mockReturnValue( 0 );
} );

describe( "ExploreResults nearby resolution", ( ) => {
  it( "includes fetched coordinates in the query when nearby with permission", async ( ) => {
    mockHasPermissions = true;
    fetchCoarseUserLocation.mockResolvedValueOnce( { latitude: 37.5, longitude: -122.1 } );
    useExplore.mockReturnValue( {
      state: mockState( { placeMode: EXPLORE_PLACE_MODE.NEARBY } ),
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => {
      const { params, enabled } = lastScrollArgs( );
      expect( params.lat ).toBeCloseTo( 37.5, 3 );
      expect( params.lng ).toBeCloseTo( -122.1, 3 );
      expect( params.radius ).toBe( 1 );
      expect( enabled ).toBe( true );
    } );
  } );

  it( "shows the permission prompt and does not fetch when nearby, no permission", async ( ) => {
    mockHasPermissions = false;
    useExplore.mockReturnValue( {
      state: mockState( { placeMode: EXPLORE_PLACE_MODE.NEARBY } ),
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    expect(
      await screen.findByText( /To view nearby organisms/ ),
    ).toBeVisible( );
    expect( fetchCoarseUserLocation ).not.toHaveBeenCalled( );
    expect( lastScrollArgs( ).enabled ).toBe( false );
  } );

  it( "dispatches worldwide without prompting when permission is blocked", async ( ) => {
    mockHasPermissions = false;
    mockHasBlockedPermissions = true;
    useExplore.mockReturnValue( {
      state: mockState( { placeMode: EXPLORE_PLACE_MODE.NEARBY } ),
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => expect( mockDispatch ).toHaveBeenCalledWith( {
      type: EXPLORE_ACTION.SET_LOCATION_WORLDWIDE,
    } ) );
    expect( screen.queryByText( /To view nearby organisms/ ) ).toBeNull( );
    expect( fetchCoarseUserLocation ).not.toHaveBeenCalled( );
  } );

  it( "dispatches worldwide when permission is granted but there is no fix", async ( ) => {
    mockHasPermissions = true;
    fetchCoarseUserLocation.mockResolvedValueOnce( null );
    useExplore.mockReturnValue( {
      state: mockState( { placeMode: EXPLORE_PLACE_MODE.NEARBY } ),
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => expect( mockDispatch ).toHaveBeenCalledWith( {
      type: EXPLORE_ACTION.SET_LOCATION_WORLDWIDE,
    } ) );
  } );

  it( "fetches worldwide without coordinates when worldwide", async ( ) => {
    mockHasPermissions = true;
    useExplore.mockReturnValue( {
      state: mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ),
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => expect( lastScrollArgs( ).enabled ).toBe( true ) );
    expect( lastScrollArgs( ).params.lat ).toBeUndefined( );
    expect( fetchCoarseUserLocation ).not.toHaveBeenCalled( );
  } );
} );

describe( "ExploreResults offline state", ( ) => {
  const mockHandlePullToRefresh = jest.fn( );

  beforeEach( ( ) => {
    refresh.mockClear( );
    mockHandlePullToRefresh.mockClear( );
    useNetInfo.mockReturnValue( { isConnected: false } );
    mockUseInfiniteExploreScroll.mockReturnValue( {
      fetchNextPage: jest.fn( ),
      isFetchingNextPage: false,
      handlePullToRefresh: mockHandlePullToRefresh,
      observations: [],
      totalResults: 0,
    } );
    mockHasPermissions = true;
    useExplore.mockReturnValue( {
      state: mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ),
      dispatch: mockDispatch,
    } );
  } );

  afterEach( ( ) => {
    useNetInfo.mockReturnValue( { isConnected: true } );
    refresh.mockResolvedValue( { isConnected: true } );
  } );

  it.each( ["map", "grid"] )(
    "shows the offline notice instead of the results in %s view when disconnected",
    async layout => {
      mockLayout = layout;
      renderComponent( <ExploreResults /> );

      expect(
        await screen.findByText( "You are offline. Tap to try again." ),
      ).toBeVisible( );
      expect( screen.queryByTestId( "ExploreObservationsList" ) ).toBeNull( );
      expect( screen.queryByTestId( "Map.MapView" ) ).toBeNull( );
    },
  );

  it( "shows results cached from an earlier search when disconnected", async ( ) => {
    mockLayout = "grid";
    mockUseInfiniteExploreScroll.mockReturnValue( {
      fetchNextPage: jest.fn( ),
      isFetchingNextPage: false,
      handlePullToRefresh: mockHandlePullToRefresh,
      observations: [{ uuid: "cached-obs", id: 1 }],
      totalResults: 1,
    } );
    renderComponent( <ExploreResults /> );

    expect( await screen.findByTestId( "ExploreObservationsList" ) ).toBeVisible( );
    // Not the notice in their place, but a banner above them
    expect( screen.queryByLabelText( "Internet Connection Required" ) ).toBeNull( );
    expect( screen.getByTestId( "ExploreConnectionBanner" ) ).toBeVisible( );
  } );

  it( "says how old cached results are when disconnected", async ( ) => {
    mockLayout = "grid";
    mockUseInfiniteExploreScroll.mockReturnValue( {
      fetchNextPage: jest.fn( ),
      isFetchingNextPage: false,
      handlePullToRefresh: mockHandlePullToRefresh,
      observations: [{ uuid: "cached-obs", id: 1 }],
      totalResults: 1,
      dataUpdatedAt: Date.now( ) - 3 * 60 * 60 * 1000,
    } );
    renderComponent( <ExploreResults /> );

    expect(
      await screen.findByText( "Offline: showing results from 3h ago. Tap to try again." ),
    ).toBeVisible( );
  } );

  it( "hands the species tab its cached results when disconnected", async ( ) => {
    useExplore.mockReturnValue( {
      state: {
        ...mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ),
        activeTab: SPECIES_TAB,
      },
      dispatch: mockDispatch,
    } );
    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => expect( mockExploreSpeciesView ).toHaveBeenCalled( ) );
    expect( mockExploreSpeciesView.mock.calls.at( -1 )[0].isConnected ).toBe( false );
    expect( screen.queryByText( "You are offline. Tap to try again." ) ).toBeNull( );
  } );

  it( "retries the search when the offline notice is tapped and we are back online", async ( ) => {
    refresh.mockResolvedValue( { isConnected: true } );
    const actor = userEvent.setup( );
    renderComponent( <ExploreResults /> );

    const offlineNotice = await screen.findByLabelText( "Internet Connection Required" );
    await actor.press( offlineNotice );

    expect( refresh ).toHaveBeenCalled( );
    await waitFor( ( ) => expect( mockHandlePullToRefresh ).toHaveBeenCalled( ) );
  } );
} );

describe( "ExploreResults observations sort", ( ) => {
  beforeEach( ( ) => {
    mockHasPermissions = true;
    mockLayout = "grid";
    mockUseInfiniteExploreScroll.mockReturnValue( {
      fetchNextPage: jest.fn( ),
      isFetchingNextPage: false,
      handlePullToRefresh: jest.fn( ),
      observations: [],
      totalResults: 1,
    } );
  } );

  const openSortSheet = async sortBy => {
    const actor = userEvent.setup( );
    useExplore.mockReturnValue( {
      state: { ...mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ), sortBy },
      dispatch: mockDispatch,
    } );
    renderComponent( <ExploreResults /> );
    await actor.press( await screen.findByLabelText( "Change observations sort order" ) );
    expect( await screen.findByText( "SORT OBSERVATIONS" ) ).toBeVisible( );
    return actor;
  };

  it( "offers most faved", async ( ) => {
    const actor = await openSortSheet( OBSERVATIONS_SORT.DATE_UPLOADED_NEWEST );

    // The observations sort applies as soon as an option is picked
    await actor.press( screen.getByText( "Most faved" ) );

    expect( mockDispatch ).toHaveBeenCalledWith( {
      type: EXPLORE_ACTION.SET_SORT,
      sortBy: OBSERVATIONS_SORT.MOST_FAVED,
    } );
  } );

  it( "shows most faved while it is the active sort", async ( ) => {
    await openSortSheet( OBSERVATIONS_SORT.MOST_FAVED );

    expect( screen.getByText( "Most faved" ) ).toBeVisible( );
  } );

  it( "doesn't offer taxonomic order", async ( ) => {
    await openSortSheet( OBSERVATIONS_SORT.DATE_UPLOADED_NEWEST );

    expect( screen.queryByText( "Taxonomic order" ) ).toBeNull( );
  } );
} );

describe( "ExploreResults species sort", ( ) => {
  const speciesTabState = {
    ...mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ),
    activeTab: SPECIES_TAB,
  };

  beforeEach( ( ) => {
    // These tests exercise the sort UI itself, not the zero-results state
    // (see "ExploreResults species tab - no results" below).
    mockUseSpeciesCount.mockReturnValue( 1 );
  } );

  const lastSpeciesViewProps = ( ) => mockExploreSpeciesView.mock.calls.at( -1 )[0];

  it( "passes default most-observed sort params to the species view", async ( ) => {
    useExplore.mockReturnValue( { state: speciesTabState, dispatch: mockDispatch } );

    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => {
      const { params } = lastSpeciesViewProps( );
      expect( params.order_by ).toBe( "count" );
      expect( params.order ).toBe( "desc" );
    } );
    expect( screen.getByLabelText( "Change species sort order" ) ).toBeVisible( );
  } );

  it( "tells the species view to sort taxonomically in taxonomic order", async ( ) => {
    useExplore.mockReturnValue( {
      state: { ...speciesTabState, speciesSortBy: SPECIES_SORT.TAXONOMY },
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => expect( lastSpeciesViewProps( ).byTaxonomy ).toBe( true ) );
    expect( lastSpeciesViewProps( ).params.order_by ).toBe( "count" );
  } );

  it( "passes ascending order to the species view when least observed is selected", async ( ) => {
    useExplore.mockReturnValue( {
      state: { ...speciesTabState, speciesSortBy: SPECIES_SORT.COUNT_ASC },
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => {
      const { params } = lastSpeciesViewProps( );
      expect( params.order_by ).toBe( "count" );
      expect( params.order ).toBe( "asc" );
    } );
  } );

  it( "dispatches SET_SPECIES_SORT when a new sort is confirmed in the sheet", async ( ) => {
    const actor = userEvent.setup( );
    useExplore.mockReturnValue( { state: speciesTabState, dispatch: mockDispatch } );

    renderComponent( <ExploreResults /> );

    await actor.press( await screen.findByLabelText( "Change species sort order" ) );
    expect( await screen.findByText( "SORT SPECIES" ) ).toBeVisible( );

    await actor.press( screen.getByText( "Least Observed" ) );
    await actor.press( screen.getByText( "CONFIRM" ) );

    expect( mockDispatch ).toHaveBeenCalledWith( {
      type: EXPLORE_ACTION.SET_SPECIES_SORT,
      speciesSortBy: SPECIES_SORT.COUNT_ASC,
    } );
  } );
} );

describe( "ExploreResults species tab - no results", ( ) => {
  const speciesTabState = {
    ...mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ),
    activeTab: SPECIES_TAB,
  };

  beforeEach( ( ) => {
    mockUseSpeciesCount.mockReturnValue( 0 );
    useExplore.mockReturnValue( { state: speciesTabState, dispatch: mockDispatch } );
  } );

  it( "hides the sort button when there are no species results", async ( ) => {
    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => {
      expect( mockExploreSpeciesView ).toHaveBeenCalled( );
    } );
    expect( screen.queryByLabelText( "Change species sort order" ) ).toBeNull( );
  } );
} );

describe( "ExploreResults observations view", ( ) => {
  beforeEach( ( ) => {
    mockHasPermissions = true;
    useExplore.mockReturnValue( {
      state: mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ),
      dispatch: mockDispatch,
    } );
    // These tests exercise the map/list views themselves, not the
    // zero-results state (see "ExploreResults observations view - no
    // results" below) -- give them a non-zero default so the map isn't
    // replaced by the no-results message out from under them.
    mockUseInfiniteExploreScroll.mockReturnValue( {
      fetchNextPage: jest.fn( ),
      isFetchingNextPage: false,
      handlePullToRefresh: jest.fn( ),
      observations: [],
      totalResults: 1,
    } );
  } );

  it( "offers map, grid, and list views", async ( ) => {
    renderComponent( <ExploreResults /> );

    expect( await screen.findByTestId( "SegmentedButton.map" ) ).toBeTruthy( );
    expect( screen.getByTestId( "SegmentedButton.grid" ) ).toBeTruthy( );
    expect( screen.getByTestId( "SegmentedButton.list" ) ).toBeTruthy( );
  } );

  it( "shows the map instead of the list in map view", async ( ) => {
    renderComponent( <ExploreResults /> );

    expect( await screen.findByTestId( "Map.MapView" ) ).toBeTruthy( );
    expect( screen.queryByTestId( "ExploreObservationsList" ) ).toBeNull( );
  } );

  it( "shows the list instead of the map in grid view", async ( ) => {
    mockLayout = "grid";
    renderComponent( <ExploreResults /> );

    expect( await screen.findByTestId( "ExploreObservationsList" ) ).toBeTruthy( );
    expect( screen.queryByTestId( "Map.MapView" ) ).toBeNull( );
  } );

  it( "persists the newly selected view when a view is tapped", async ( ) => {
    const actor = userEvent.setup( );
    renderComponent( <ExploreResults /> );

    await actor.press( await screen.findByTestId( "SegmentedButton.grid" ) );

    expect( mockWriteLayoutToStorage ).toHaveBeenCalledWith( "grid" );
  } );

  it( "hides the sort button in map view", async ( ) => {
    renderComponent( <ExploreResults /> );

    await screen.findByTestId( "Map.MapView" );
    expect( screen.queryByLabelText( "Change observations sort order" ) ).toBeNull( );
  } );

  it( "shows the sort button in grid view", async ( ) => {
    mockLayout = "grid";
    renderComponent( <ExploreResults /> );

    expect(
      await screen.findByLabelText( "Change observations sort order" ),
    ).toBeTruthy( );
  } );

  it( "leaves the location filter alone when the current location button is pressed", async ( ) => {
    const actor = userEvent.setup( );
    renderComponent( <ExploreResults /> );

    await actor.press( await screen.findByTestId( "Map.CurrentLocationButton" ) );

    expect( mockDispatch ).not.toHaveBeenCalledWith( {
      type: EXPLORE_ACTION.SET_LOCATION_NEARBY,
    } );
  } );

  it(
    "shows the permission prompt instead of the map when nearby without permission",
    async ( ) => {
      mockHasPermissions = false;
      useExplore.mockReturnValue( {
        state: mockState( { placeMode: EXPLORE_PLACE_MODE.NEARBY } ),
        dispatch: mockDispatch,
      } );

      renderComponent( <ExploreResults /> );

      expect( await screen.findByText( /To view nearby organisms/ ) ).toBeVisible( );
      expect( screen.queryByTestId( "Map.MapView" ) ).toBeNull( );
      expect( screen.queryByTestId( "SegmentedButton.map" ) ).toBeNull( );
    },
  );

  it( "frames the map to the bounding box of the place filter", async ( ) => {
    mockUseInfiniteExploreScroll.mockReturnValue( {
      fetchNextPage: jest.fn( ),
      isFetchingNextPage: false,
      handlePullToRefresh: jest.fn( ),
      observations: [],
      totalBounds: {
        swlat: 10, swlng: 20, nelat: 30, nelng: 40,
      },
      totalResults: 1,
    } );
    useExplore.mockReturnValue( {
      state: mockState( {
        placeMode: EXPLORE_PLACE_MODE.PLACE,
        place: { id: 1, display_name: "Berkeley" },
      } ),
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => expect(
      screen.getByTestId( "Map.MapView" ).props.initialRegion.latitude,
    ).toBe( 50 ) );
    expect( screen.getByTestId( "Map.MapView" ).props.initialRegion.longitude ).toBe( 0 );
  } );

  it( "searches the visible map area when redo search is pressed", async ( ) => {
    const actor = userEvent.setup( );
    renderComponent( <ExploreResults /> );

    const map = await screen.findByTestId( "Map.MapView" );
    await act( async ( ) => {
      map.props.onPanDrag( );
    } );
    await actor.press( screen.getByText( "REDO SEARCH IN MAP AREA" ) );

    expect( mockDispatch ).toHaveBeenCalledWith( {
      type: EXPLORE_ACTION.SET_LOCATION_MAP_AREA,
      bounds: {
        swlat: 1, swlng: 2, nelat: 3, nelng: 4,
      },
    } );
  } );
} );

describe( "ExploreResults observations view - no results", ( ) => {
  beforeEach( ( ) => {
    mockHasPermissions = true;
    useExplore.mockReturnValue( {
      state: mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ),
      dispatch: mockDispatch,
    } );
    mockUseInfiniteExploreScroll.mockReturnValue( {
      fetchNextPage: jest.fn( ),
      isFetchingNextPage: false,
      isLoading: false,
      handlePullToRefresh: jest.fn( ),
      observations: [],
      totalResults: 0,
    } );
  } );

  it( "still renders the map with no no-results message when there are no results", async ( ) => {
    renderComponent( <ExploreResults /> );

    expect( await screen.findByTestId( "Map.MapView" ) ).toBeTruthy( );
    expect( screen.queryByText( /No results found/ ) ).toBeNull( );
  } );

  it( "hides the sort button in map view when there are no results", async ( ) => {
    renderComponent( <ExploreResults /> );

    await screen.findByTestId( "Map.MapView" );
    expect( screen.queryByLabelText( "Change observations sort order" ) ).toBeNull( );
  } );

  it( "still shows the segmented view buttons when there are no results", async ( ) => {
    renderComponent( <ExploreResults /> );

    expect( await screen.findByTestId( "SegmentedButton.map" ) ).toBeTruthy( );
  } );

  it( "shows the no-results message in grid view too", async ( ) => {
    mockLayout = "grid";
    renderComponent( <ExploreResults /> );

    expect( await screen.findByText( /No results found/ ) ).toBeVisible( );
  } );
} );

describe( "ExploreResults observers and identifiers views", ( ) => {
  const advancedState = tab => ( {
    ...mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ),
    activeTab: tab,
  } );

  it.each( [OBSERVERS_TAB, IDENTIFIERS_TAB] )(
    "shows the users list on the %s tab",
    async tab => {
      useExplore.mockReturnValue( {
        state: advancedState( tab ),
        dispatch: mockDispatch,
      } );

      renderComponent( <ExploreResults /> );

      await waitFor( ( ) => {
        expect( lastUsersViewTab( ) ).toBe( tab );
      } );
    },
  );

  it( "offers no sort on the observers tab", async ( ) => {
    useExplore.mockReturnValue( {
      state: advancedState( OBSERVERS_TAB ),
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    await waitFor( ( ) => {
      expect( mockExploreUsersView ).toHaveBeenCalled( );
    } );
    expect( screen.queryByLabelText( "Change observations sort order" ) ).toBeNull( );
  } );

  it( "shows the observers total reported by the list", async ( ) => {
    mockExploreUsersView.mockImplementation( ( { onCount } ) => {
      React.useEffect( ( ) => { onCount?.( 1234 ); }, [onCount] );
      return null;
    } );
    useExplore.mockReturnValue( {
      state: advancedState( OBSERVERS_TAB ),
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    expect( await screen.findByTestId( "ExploreResults.totalCount" ) )
      .toHaveTextContent( "1,234 Observers" );
    mockExploreUsersView.mockImplementation( ( ) => null );
  } );
} );

describe( "ExploreResults view picker", ( ) => {
  it( "switches to the view picked from the header view button", async ( ) => {
    useExplore.mockReturnValue( {
      state: mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ),
      dispatch: mockDispatch,
    } );

    renderComponent( <ExploreResults /> );

    const user = userEvent.setup( );
    await user.press( await screen.findByTestId( "ExploreHeader.viewButton" ) );
    await user.press( await screen.findByText( "Life List" ) );

    expect( mockDispatch ).toHaveBeenCalledWith( {
      type: EXPLORE_ACTION.SET_ACTIVE_TAB,
      tab: LIFELIST_TAB,
    } );
  } );
} );

describe( "ExploreResults when the Explore tab is pressed again", ( ) => {
  const pressTabOn = activeTab => {
    const handlePullToRefresh = jest.fn( );
    mockUseInfiniteExploreScroll.mockReturnValue( {
      fetchNextPage: jest.fn( ),
      isFetchingNextPage: false,
      handlePullToRefresh,
      observations: [],
      totalResults: 0,
    } );
    useExplore.mockReturnValue( {
      state: { ...mockState( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } ), activeTab },
      dispatch: mockDispatch,
    } );
    renderComponent( <ExploreResults /> );
    act( ( ) => mockPressTab( ) );
    return handlePullToRefresh;
  };

  it( "reloads the observations", ( ) => {
    expect( pressTabOn( OBSERVATIONS_TAB ) ).toHaveBeenCalledTimes( 1 );
  } );

  it( "leaves the observations alone in another view", ( ) => {
    expect( pressTabOn( SPECIES_TAB ) ).not.toHaveBeenCalled( );
  } );
} );
