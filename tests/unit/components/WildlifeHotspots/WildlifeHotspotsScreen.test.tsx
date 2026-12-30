import {
  act, fireEvent, screen, waitFor,
} from "@testing-library/react-native";
import type { Hotspot, RoutePoint } from "components/WildlifeHotspots/hooks/useRouteHotspots";
import { fetchOSRMRoute } from "components/WildlifeHotspots/hooks/useRouteHotspots";
import WildlifeHotspotsScreen from "components/WildlifeHotspots/WildlifeHotspotsScreen";
import initI18next from "i18n/initI18next";
import React from "react";
import useStore from "stores/useStore";
import colors from "styles/tailwindColors";
import { renderComponent } from "tests/helpers/render";

const mockHotspot = ( id: string, latitude: number, observationCount: number ): Hotspot => ( {
  id,
  centerLatitude: latitude,
  centerLongitude: -122.3,
  area: { lat: latitude, lng: -122.3, radiusKm: 1 },
  observationCount,
  detourMinutes: 5,
  speciesCount: 1,
  topSpecies: [],
  observations: [],
} );
const mockHotspots = [mockHotspot( "first", 37.78, 11 ), mockHotspot( "second", 37.79, 22 )];
const mockPlainRoute = [
  { latitude: 37.77, longitude: -122.42 },
  { latitude: 37.8, longitude: -122.27 },
];

jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useNavigation: ( ) => ( { push: jest.fn( ) } ),
} ) );

const mockRefetch = jest.fn( );
let mockPressTab: ( ) => void;
jest.mock( "sharedHooks/useActiveTabPress", ( ) => ( {
  __esModule: true,
  default: ( onPress: ( ) => void ) => { mockPressTab = onPress; },
} ) );

jest.mock( "components/WildlifeHotspots/hooks/useRouteHotspots", ( ) => ( {
  ...jest.requireActual( "components/WildlifeHotspots/hooks/useRouteHotspots" ),
  fetchOSRMRoute: jest.fn( ),
  useRouteHotspots: ( ) => ( {
    hotspots: mockHotspots,
    routeCoords: mockPlainRoute,
    routeDurationSec: 600,
    loading: false,
    error: null,
    refetch: mockRefetch,
  } ),
} ) );

jest.mock( "sharedHelpers/locationHistoryTracker", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/locationHistoryTracker" ),
  getLatestTrackedLocation: jest.fn( ( ) => Promise.resolve( null ) ),
} ) );
jest.mock( "sharedHelpers/fetchAccurateUserLocation", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => Promise.resolve( null ) ),
} ) );

jest.mock( "components/SharedComponents/Map/Map", ( ) => {
  const { View } = jest.requireActual( "react-native" );
  return {
    __esModule: true,
    default: ( { mapChildren }: { mapChildren: React.ReactNode } ) => <View>{mapChildren}</View>,
  };
} );

// Every card at once, so any hotspot can be selected by pressing its card
jest.mock( "react-native-reanimated-carousel", ( ) => {
  const { View } = jest.requireActual( "react-native" );
  return {
    __esModule: true,
    default: ( { data, renderItem }: {
      data: { id: string }[];
      renderItem: ( info: { item: { id: string }; index: number } ) => React.ReactNode;
    } ) => data.map( ( item, index ) => (
      <View key={item.id}>{renderItem( { item, index } )}</View>
    ) ),
  };
} );

const mockFetchRoute = fetchOSRMRoute as jest.MockedFunction<typeof fetchOSRMRoute>;

const routeThrough = ( { centerLatitude, centerLongitude }: Hotspot ): RoutePoint[] => [
  mockPlainRoute[0],
  { latitude: centerLatitude, longitude: centerLongitude },
  mockPlainRoute[1],
];

// Coordinates of the selected hotspot's route on the map, or null if none
const drawnHotspotRoute = ( ) => screen.UNSAFE_root.findAll(
  node => node.props.strokeColor === colors.inatGreen && node.props.coordinates,
)[0]?.props.coordinates ?? null;

const pressCard = ( observationCount: number ) => fireEvent.press(
  screen.getByLabelText( new RegExp( `^Hotspot .*${observationCount} observations` ) ),
);

const hotspotMarker = ( id: string ) => screen.getByTestId(
  `WildlifeHotspotsScreen.hotspotMarker.${id}`,
);

const dragMarker = ( id: string, coordinate: RoutePoint ) => fireEvent(
  hotspotMarker( id ),
  "dragEnd",
  { nativeEvent: { coordinate } },
);

describe( "WildlifeHotspotsScreen", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  beforeEach( ( ) => {
    mockFetchRoute.mockReset( );
    useStore.getState( ).layout.setHotspotStops( mockPlainRoute.map( ( point, i ) => ( {
      id: `stop-${i}`, text: `Stop ${i}`, point,
    } ) ) );
    useStore.getState( ).layout.setHotspotSelectedId( null );
    useStore.setState( state => ( { layout: { ...state.layout, movedHotspots: {} } } ) );
  } );

  it( "shows no hotspot route when the newly selected one's can't be fetched", async ( ) => {
    mockFetchRoute.mockResolvedValueOnce( {
      coords: routeThrough( mockHotspots[0] ), durationSec: 900,
    } );
    renderComponent( <WildlifeHotspotsScreen /> );
    await waitFor( ( ) => expect( drawnHotspotRoute( ) )
      .toEqual( routeThrough( mockHotspots[0] ) ) );

    mockFetchRoute.mockRejectedValueOnce( new Error( "Network request failed" ) );
    pressCard( 22 );
    await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 2 ) );
    await waitFor( ( ) => expect( screen.queryByText( /Loading route/i ) ).toBeNull( ) );
    expect( drawnHotspotRoute( ) ).toBeNull( );
  } );

  it( "ignores a route that arrives after another hotspot was selected", async ( ) => {
    let answerFirst: ( route: { coords: RoutePoint[]; durationSec: number } ) => void = jest.fn( );
    mockFetchRoute.mockReturnValueOnce( new Promise( resolve => { answerFirst = resolve; } ) );
    renderComponent( <WildlifeHotspotsScreen /> );
    await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 1 ) );

    mockFetchRoute.mockRejectedValueOnce( new Error( "Network request failed" ) );
    pressCard( 22 );
    await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 2 ) );
    await act( async ( ) => {
      answerFirst( { coords: routeThrough( mockHotspots[0] ), durationSec: 900 } );
    } );
    expect( drawnHotspotRoute( ) ).toBeNull( );
  } );

  it( "searches again from the first hotspot when the Explore tab is pressed", async ( ) => {
    mockFetchRoute.mockImplementation( ( ) => Promise.resolve( {
      coords: routeThrough( mockHotspots[0] ), durationSec: 900,
    } ) );
    renderComponent( <WildlifeHotspotsScreen /> );
    await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 1 ) );
    pressCard( 22 );
    await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 2 ) );

    await act( async ( ) => mockPressTab( ) );

    expect( mockRefetch ).toHaveBeenCalledTimes( 1 );
    expect( mockFetchRoute ).toHaveBeenCalledTimes( 3 );
    expect( mockFetchRoute.mock.lastCall ).toEqual( mockFetchRoute.mock.calls[0] );
  } );

  describe( "dragging a hotspot", ( ) => {
    const dropPoint = { latitude: 37.785, longitude: -122.35 };

    it( "selects it and routes through where it was dropped", async ( ) => {
      mockFetchRoute.mockResolvedValue( { coords: mockPlainRoute, durationSec: 1320 } );
      renderComponent( <WildlifeHotspotsScreen /> );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 1 ) );

      dragMarker( "second", dropPoint );
      // Reported by the same touch, so it must not deselect the hotspot
      fireEvent( hotspotMarker( "second" ), "press" );

      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 2 ) );
      expect( mockFetchRoute.mock.lastCall?.[0] )
        .toEqual( [mockPlainRoute[0], dropPoint, mockPlainRoute[1]] );
      expect( hotspotMarker( "second" ).props.coordinate ).toEqual( dropPoint );
      // 1320 s through the hotspot, against 600 s without it
      expect( await screen.findByText( /12 min/ ) ).toBeVisible( );
      expect( useStore.getState( ).layout.hotspotSelectedId ).toBe( "second" );
    } );

    it( "keeps it where it was dropped when the screen reopens", async ( ) => {
      mockFetchRoute.mockResolvedValue( { coords: mockPlainRoute, durationSec: 900 } );
      const { unmount } = renderComponent( <WildlifeHotspotsScreen /> );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 1 ) );
      dragMarker( "second", dropPoint );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 2 ) );
      unmount( );

      renderComponent( <WildlifeHotspotsScreen /> );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 3 ) );
      expect( hotspotMarker( "second" ).props.coordinate ).toEqual( dropPoint );
    } );

    it( "moves its stop when it's on the route", async ( ) => {
      mockFetchRoute.mockResolvedValue( { coords: mockPlainRoute, durationSec: 900 } );
      const [start, end] = useStore.getState( ).layout.hotspotStops ?? [];
      useStore.getState( ).layout.setHotspotStops( [start, {
        id: "hotspot-stop",
        text: "Hotspot",
        point: { latitude: 37.79, longitude: -122.3 },
        fromHotspot: true,
      }, end] );
      renderComponent( <WildlifeHotspotsScreen /> );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 1 ) );

      await act( async ( ) => { dragMarker( "second", dropPoint ); } );

      expect( useStore.getState( ).layout.hotspotStops?.map( s => s.point ) )
        .toEqual( [mockPlainRoute[0], dropPoint, mockPlainRoute[1]] );
    } );
  } );
} );
