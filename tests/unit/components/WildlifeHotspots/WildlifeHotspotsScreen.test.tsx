import {
  act, fireEvent, screen, waitFor,
} from "@testing-library/react-native";
import type { Hotspot, RoutePoint } from "components/WildlifeHotspots/hooks/useRouteHotspots";
import { fetchOSRMRoute } from "components/WildlifeHotspots/hooks/useRouteHotspots";
import WildlifeHotspotsScreen from "components/WildlifeHotspots/WildlifeHotspotsScreen";
import initI18next from "i18n/initI18next";
import React from "react";
import { Linking } from "react-native";
import type { Region } from "react-native-maps";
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
const mockInitialHotspots = [mockHotspot( "first", 37.78, 11 ), mockHotspot( "second", 37.79, 22 )];
let mockHotspots = mockInitialHotspots;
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

let mockMoveMap: ( region: Region ) => void;
let mockMapTiles: { tileMapParams?: object | null; withObsTiles?: boolean };
jest.mock( "components/SharedComponents/Map/Map", ( ) => {
  const { View } = jest.requireActual( "react-native" );
  return {
    __esModule: true,
    default: ( {
      mapChildren, onViewportChange, tileMapParams, withObsTiles,
    }: {
      mapChildren: React.ReactNode;
      onViewportChange: ( region: Region ) => void;
      tileMapParams?: object | null;
      withObsTiles?: boolean;
    } ) => {
      mockMoveMap = onViewportChange;
      mockMapTiles = { tileMapParams, withObsTiles };
      return <View>{mapChildren}</View>;
    },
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

// The stop list, with the getIndex the shared mock of this library leaves out
jest.mock( "react-native-draggable-flatlist", ( ) => {
  const { View } = jest.requireActual( "react-native" );
  return {
    __esModule: true,
    NestableDraggableFlatList: View,
    NestableScrollContainer: View,
    ScaleDecorator: ( { children }: { children: React.ReactNode } ) => children,
    default: ( { data, renderItem }: {
      data: { id: string }[];
      renderItem: ( info: object ) => React.ReactNode;
    } ) => data.map( ( item, index ) => (
      <View key={item.id}>
        {renderItem( {
          item, getIndex: ( ) => index, drag: jest.fn( ), isActive: false,
        } )}
      </View>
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
    mockHotspots = mockInitialHotspots;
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

  it( "reports the map's viewport, and again when the search changes", async ( ) => {
    const region = {
      latitude: 37, longitude: -122, latitudeDelta: 1, longitudeDelta: 1,
    };
    const onViewportChange = jest.fn( );
    const { rerender } = renderComponent(
      <WildlifeHotspotsScreen onViewportChange={onViewportChange} />,
    );
    await act( async ( ) => mockMoveMap( region ) );
    expect( onViewportChange ).toHaveBeenLastCalledWith( region );

    const onViewportChangeForNewSearch = jest.fn( );
    renderComponent(
      <WildlifeHotspotsScreen onViewportChange={onViewportChangeForNewSearch} />,
      rerender,
    );
    await act( async ( ) => undefined );
    expect( onViewportChangeForNewSearch ).toHaveBeenCalledWith( region );
  } );

  it( "maps the observations hotspots are made from while the heatmap is on", async ( ) => {
    mockFetchRoute.mockRejectedValue( new Error( "Network request failed" ) );
    renderComponent( <WildlifeHotspotsScreen
      filterParams={{
        taxon_id: 3, place_id: 14, lat: 37, lng: -122, radius: 50, hotspotMode: "none",
      }}
    /> );
    await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalled( ) );
    expect( mockMapTiles.withObsTiles ).toBe( false );

    act( ( ) => useStore.getState( ).layout.setIsHotspotHeatmapShown( true ) );
    expect( mockMapTiles ).toEqual( {
      tileMapParams: { taxon_id: 3, verifiable: true },
      withObsTiles: true,
    } );
    act( ( ) => useStore.getState( ).layout.setIsHotspotHeatmapShown( false ) );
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
      // Still the same hotspot, on the route
      expect( screen.getByText( "A" ) ).toBeVisible( );
      expect( hotspotMarker( "second" ).props.coordinate ).toEqual( dropPoint );
    } );

    it( "moves a stop whose hotspot the search didn't find", async ( ) => {
      mockFetchRoute.mockResolvedValue( { coords: mockPlainRoute, durationSec: 900 } );
      const [start, end] = useStore.getState( ).layout.hotspotStops ?? [];
      useStore.getState( ).layout.setHotspotStops( [start, {
        id: "gone",
        text: "Hotspot",
        point: { latitude: 37.7, longitude: -122.3 },
        fromHotspot: true,
      }, end] );
      renderComponent( <WildlifeHotspotsScreen /> );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalledTimes( 1 ) );

      fireEvent(
        screen.getByTestId( "WildlifeHotspotsScreen.stopMarker.gone" ),
        "dragEnd",
        { nativeEvent: { coordinate: dropPoint } },
      );

      expect( useStore.getState( ).layout.hotspotStops?.map( s => s.point ) )
        .toEqual( [mockPlainRoute[0], dropPoint, mockPlainRoute[1]] );
    } );
  } );

  describe( "hotspots added to the route", ( ) => {
    const hotspotStop = ( id: string, latitude: number ) => ( {
      id, text: "Hotspot", point: { latitude, longitude: -122.3 }, fromHotspot: true,
    } );
    const [start, end] = mockPlainRoute.map( ( point, i ) => ( {
      id: `stop-${i}`, text: `Stop ${i}`, point,
    } ) );

    beforeEach( ( ) => {
      mockFetchRoute.mockRejectedValue( new Error( "Network request failed" ) );
    } );

    it( "changes from a number to a letter on the map, card and stop list", async ( ) => {
      renderComponent( <WildlifeHotspotsScreen /> );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalled( ) );
      // One on the pin and one on the card
      expect( screen.getAllByText( "2" ) ).toHaveLength( 2 );

      fireEvent.press( screen.getAllByTestId( "HotspotListItem.addToRoute" )[1] );
      // The carousel is only shown while a hotspot is selected
      expect( screen.getAllByText( "A" ).length ).toBeGreaterThan( 0 );
      expect( screen.queryByText( "2" ) ).toBeNull( );
      fireEvent.press( screen.getByTestId( "WildlifeHotspotsScreen.stopsSummary" ) );
      expect( screen.getByDisplayValue( "Hotspot A" ) ).toBeVisible( );
    } );

    it( "keeps one lettered pin when the new search finds the hotspot nearby", async ( ) => {
      const { rerender } = renderComponent( <WildlifeHotspotsScreen /> );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalled( ) );
      fireEvent.press( screen.getAllByTestId( "HotspotListItem.addToRoute" )[1] );

      mockHotspots = [mockInitialHotspots[0], mockHotspot( "second-shifted", 37.793, 23 )];
      renderComponent( <WildlifeHotspotsScreen />, rerender );

      await waitFor( ( ) => expect( screen.getByLabelText( "Hotspot A, 23 observations" ) )
        .toBeVisible( ) );
      expect( screen.queryByText( "2" ) ).toBeNull( );
      expect( screen.queryByTestId( /stopMarker/ ) ).toBeNull( );
      // At the stop, where the route goes
      expect( hotspotMarker( "second-shifted" ).props.coordinate )
        .toEqual( { latitude: 37.79, longitude: -122.3 } );
    } );

    it( "letters stops in route order and numbers the other hotspots from 1", async ( ) => {
      useStore.getState( ).layout.setHotspotStops( [
        // Not among the hotspots found
        start, hotspotStop( "gone", 37.775 ), hotspotStop( "added", 37.78 ), end,
      ] );
      renderComponent( <WildlifeHotspotsScreen /> );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalled( ) );

      expect( screen.getAllByText( "A" ) ).toHaveLength( 1 );
      expect( screen.getAllByText( "B" ) ).toHaveLength( 2 );
      expect( screen.getByLabelText( "Hotspot B, 11 observations" ) ).toBeVisible( );
      expect( screen.getByLabelText( "Hotspot 1, 22 observations" ) ).toBeVisible( );
      fireEvent.press( screen.getByTestId( "WildlifeHotspotsScreen.stopsSummary" ) );
      expect( screen.getByDisplayValue( "Hotspot A" ) ).toBeVisible( );
      expect( screen.getByDisplayValue( "Hotspot B" ) ).toBeVisible( );
    } );

    it( "orders cards by letter, then number, and opens on hotspot 1", async ( ) => {
      mockHotspots = [...mockInitialHotspots, mockHotspot( "third", 37.785, 33 )];
      useStore.getState( ).layout.setHotspotStops( [
        start, hotspotStop( "a", 37.785 ), hotspotStop( "b", 37.78 ), end,
      ] );
      renderComponent( <WildlifeHotspotsScreen /> );
      await waitFor( ( ) => expect( mockFetchRoute ).toHaveBeenCalled( ) );

      expect( screen.getAllByLabelText( /^Hotspot .* observations$/ )
        .map( card => card.props.accessibilityLabel ) ).toEqual( [
        "Hotspot A, 33 observations",
        "Hotspot B, 11 observations",
        "Hotspot 1, 22 observations",
      ] );
      expect( useStore.getState( ).layout.hotspotSelectedId ).toBe( "second" );
    } );
  } );

  it( "lists at most 10 recent addresses, and finds older ones by typing", async ( ) => {
    const { hotspotStops: stops, addHotspotAddress } = useStore.getState( ).layout;
    // Oldest first, so 12 is the most recent
    Array.from( { length: 12 }, ( _, i ) => i + 1 ).forEach( n => addHotspotAddress( {
      place_id: `cap-${n}`, display_name: `${n} Cap Street`, lat: "37.8", lon: "-122.4",
    } ) );
    // A stop without a location opens the stop list
    useStore.getState( ).layout.setHotspotStops( [
      { id: "cap-start", text: "", point: null },
      { id: "cap-end", text: "", point: null },
    ] );
    renderComponent( <WildlifeHotspotsScreen /> );
    const input = ( await screen.findAllByLabelText( /./ ) )
      .find( node => node.props.onChangeText );
    fireEvent( input, "focus" );
    expect( await screen.findAllByText( / Cap Street$/ ) ).toHaveLength( 10 );
    expect( screen.queryByText( "2 Cap Street" ) ).toBeNull( );
    fireEvent.changeText( input, "2 " );
    expect( await screen.findByText( "2 Cap Street" ) ).toBeVisible( );
    useStore.getState( ).layout.setHotspotStops( stops );
  } );

  it( "opens an address typed over a hotspot stop as an address in Google Maps", async ( ) => {
    const address = "Muir Woods, 1 Muir Woods Rd, Mill Valley, CA";
    const openURL = jest.spyOn( Linking, "openURL" ).mockResolvedValue( true );
    mockFetchRoute.mockRejectedValue( new Error( "Network request failed" ) );
    useStore.getState( ).layout.addHotspotAddress( {
      place_id: "muir", display_name: address, lat: "37.89", lon: "-122.57",
    } );
    const hotspotStop = ( id: string, latitude: number ) => ( {
      id, text: "Hotspot", point: { latitude, longitude: -122.3 }, fromHotspot: true,
    } );
    useStore.getState( ).layout.setHotspotStops( [
      { id: "start", text: "Start St", point: mockPlainRoute[0] },
      hotspotStop( "typed-over", 37.78 ),
      hotspotStop( "kept", 37.79 ),
      { id: "end", text: "End Ave", point: mockPlainRoute[1] },
    ] );
    renderComponent( <WildlifeHotspotsScreen /> );
    fireEvent.press( screen.getByTestId( "WildlifeHotspotsScreen.stopsSummary" ) );
    const input = screen.getByDisplayValue( "Hotspot A" );
    fireEvent( input, "focus" );
    fireEvent.changeText( input, "Muir" );
    fireEvent.press( await screen.findByText( address ) );
    fireEvent.press( screen.getByTestId( "WildlifeHotspotsScreen.openInGoogleMaps" ) );

    const url = openURL.mock.lastCall?.[0] ?? "";
    expect( url ).not.toContain( "|" );
    expect( new URL( url ).searchParams.get( "waypoints" ) ).toBe( `${address}|37.79,-122.3` );
  } );
} );
