import {
  act, screen, userEvent, waitFor,
} from "@testing-library/react-native";
import ExploreMapView from "components/Explore/components/ExploreMapView";
import mapTargetKey from "components/Explore/helpers/mapTargetKey";
import i18next from "i18next";
import { EXPLORE_PLACE_MODE } from "providers/ExploreContext";
import React from "react";
import { animateToRegion, getMapBoundaries } from "react-native-maps";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

// Map asks for location permission on mount. Without this the real hook
// resolves after the test body has finished and React complains about state
// updates outside of act( ).
jest.mock( "sharedHooks/useLocationPermission", ( ) => ( {
  __esModule: true,
  default: ( ) => ( {
    hasPermissions: true,
    hasBlockedPermissions: false,
    renderPermissionsGate: ( ) => null,
    requestPermissions: jest.fn( ),
  } ),
} ) );

const mockFetchPlace = jest.fn( );
jest.mock( "api/places", ( ) => ( {
  __esModule: true,
  default: ( ...args ) => mockFetchPlace( ...args ),
} ) );

const mockLogError = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => {
  const makeLogger = ( ) => ( {
    debug: jest.fn( ),
    info: jest.fn( ),
    warn: jest.fn( ),
    error: ( ...args ) => mockLogError( ...args ),
    extend: ( ) => makeLogger( ),
  } );
  const log = makeLogger( );
  return { log, logWithoutRemote: log };
} );

const mockQueryParams = {
  per_page: 20,
  order_by: "created_at",
  order: "desc",
  verifiable: true,
  taxon_id: 42,
};

const mockTotalBounds = {
  swlat: 10,
  swlng: 20,
  nelat: 30,
  nelng: 40,
};

const renderMapView = ( props, update = null ) => renderComponent(
  <ExploreMapView
    appliedSearchCount={0}
    isLoading={false}
    placeMode={EXPLORE_PLACE_MODE.WORLDWIDE}
    queryParams={mockQueryParams}
    // eslint-disable-next-line react/jsx-props-no-spreading
    {...props}
  />,
  update,
);

const mapProps = ( ) => screen.getByTestId( "Map.MapView" ).props;

describe( "ExploreMapView", ( ) => {
  beforeEach( ( ) => {
    animateToRegion.mockClear( );
  } );

  it( "shows a loading indicator while results are loading", ( ) => {
    renderMapView( { isLoading: true } );

    expect( screen.getByTestId( "ExploreMapView.loading" ) ).toBeTruthy( );
  } );

  it( "hides the loading indicator once results have loaded", ( ) => {
    renderMapView( { isLoading: false } );

    expect( screen.queryByTestId( "ExploreMapView.loading" ) ).toBeNull( );
  } );

  it( "shows the whole world when a worldwide search has no bounds yet", ( ) => {
    renderMapView( { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE } );

    expect( mapProps( ).initialRegion ).toEqual( {
      latitude: 0,
      longitude: 0,
      latitudeDelta: 180,
      longitudeDelta: 180,
    } );
  } );

  it( "frames a worldwide search on the results, so a regional taxon isn't off screen", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.WORLDWIDE,
      totalBounds: mockTotalBounds,
    } );

    const { initialRegion } = mapProps( );
    expect( initialRegion.latitude ).toBe( 20 );
    expect( initialRegion.longitude ).toBe( 30 );
  } );

  it( "zooms to the user's coordinates when the search is nearby", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.NEARBY,
      nearbyCoords: { lat: 37.5, lng: -122.1, radius: 1 },
    } );

    const { initialRegion } = mapProps( );
    expect( initialRegion.latitude ).toBe( 37.5 );
    expect( initialRegion.longitude ).toBe( -122.1 );
    // just the default 1 km radius circle: 2 km tall and wide
    expect( initialRegion.latitudeDelta ).toBeCloseTo( 2000 / 110996, 4 );
    expect( initialRegion.longitudeDelta ).toBeCloseTo( 2000 / 88412, 4 );
  } );

  it( "fits the map to the nearby search radius", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.NEARBY,
      nearbyCoords: { lat: 0, lng: 0 },
      queryParams: {
        ...mockQueryParams, lat: 0, lng: 0, radius: 50,
      },
    } );

    const { initialRegion } = mapProps( );
    expect( initialRegion.latitudeDelta ).toBeCloseTo( 100000 / 110574, 3 );
    expect( initialRegion.longitudeDelta ).toBeCloseTo( 100000 / 111320, 3 );
  } );

  it( "ignores the result bounds when the search is nearby", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.NEARBY,
      nearbyCoords: { lat: 37.5, lng: -122.1, radius: 1 },
      totalBounds: mockTotalBounds,
    } );

    expect( mapProps( ).initialRegion.latitude ).toBe( 37.5 );
  } );

  it( "frames the results when the search is for a place", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.PLACE,
      totalBounds: mockTotalBounds,
    } );

    const { initialRegion } = mapProps( );
    expect( initialRegion.latitude ).toBe( 20 );
    expect( initialRegion.longitude ).toBe( 30 );
    expect( initialRegion.latitudeDelta ).toBe( 28 );
    expect( initialRegion.longitudeDelta ).toBe( 28 );
  } );

  it( "frames a place search on the place's bounding box, not the results", async ( ) => {
    mockFetchPlace.mockResolvedValue( {
      id: 1,
      bounding_box_geojson: {
        coordinates: [[[-10, 40], [10, 40], [10, 60], [-10, 60], [-10, 40]]],
      },
    } );
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.PLACE,
      placeId: 1,
      totalBounds: mockTotalBounds,
    } );

    await waitFor( ( ) => expect( mapProps( ).initialRegion.latitude ).toBe( 50 ) );
    expect( mockFetchPlace ).toHaveBeenCalledWith( 1, expect.anything( ) );
    const { initialRegion } = mapProps( );
    expect( initialRegion.longitude ).toBe( 0 );
    // exactly the place's bounding box, with no padding around it
    expect( initialRegion.latitudeDelta ).toBe( 20 );
    expect( initialRegion.longitudeDelta ).toBe( 20 );
  } );

  it( "shows the whole world and logs an error when a place has no bounding box", async ( ) => {
    mockLogError.mockClear( );
    mockFetchPlace.mockResolvedValue( { id: 2 } );
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.PLACE,
      placeId: 2,
      totalBounds: mockTotalBounds,
    } );

    await waitFor( ( ) => expect( mockLogError ).toHaveBeenCalledWith(
      expect.stringContaining( "No bounding box for Explore place 2" ),
    ) );
    expect( animateToRegion ).toHaveBeenCalledWith( expect.objectContaining( {
      latitude: 0,
      longitude: 0,
      latitudeDelta: 180,
      longitudeDelta: 180,
    } ) );
  } );

  it( "keeps the map up at world scale until a place's bounds load", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.PLACE,
      totalBounds: undefined,
    } );

    expect( mapProps( ).initialRegion.latitudeDelta ).toBe( 180 );
    expect( screen.queryByTestId( "ExploreMapView.loading" ) ).toBeNull( );
  } );

  it( "shows the whole world when a worldwide search's bounds cover the globe", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.WORLDWIDE,
      totalBounds: {
        swlat: -85, swlng: -180, nelat: 85, nelng: 180,
      },
    } );

    expect( mapProps( ).initialRegion.latitudeDelta ).toBe( 180 );
    expect( mapProps( ).initialRegion.longitudeDelta ).toBe( 180 );
  } );

  it( "shows the whole world when a worldwide search's bounds wrap the whole globe", ( ) => {
    // What the API hands back for Animalia: a 360 degree box encoded as an
    // antimeridian crossing that ends just west of 0
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.WORLDWIDE,
      totalBounds: {
        swlat: -84.41, swlng: 0, nelat: 89.99, nelng: -1.68e-7,
      },
    } );

    expect( mapProps( ).initialRegion ).toEqual( {
      latitude: 0,
      longitude: 0,
      latitudeDelta: 180,
      longitudeDelta: 180,
    } );
  } );

  it( "frames a worldwide search on a taxon that straddles the antimeridian", ( ) => {
    // Prosopeia tabuensis, a Fijian parrot: 11 degrees wide, not 352
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.WORLDWIDE,
      totalBounds: {
        swlat: -21.39, swlng: 177.19, nelat: -16.55, nelng: -174.91,
      },
    } );

    const { initialRegion } = mapProps( );
    expect( initialRegion.longitudeDelta ).toBeCloseTo( 7.9 * 1.4 );
    expect( initialRegion.longitude ).toBeCloseTo( -178.86 );
  } );

  it( "frames a place that crosses the antimeridian on the right side of the world", ( ) => {
    // The United States, wrapping via the Aleutians
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.PLACE,
      totalBounds: {
        swlat: 18.8, swlng: 172.61, nelat: 71.44, nelng: -66.8,
      },
    } );

    const { initialRegion } = mapProps( );
    expect( initialRegion.longitude ).toBeCloseTo( -127.095 );
    expect( initialRegion.longitudeDelta ).toBeCloseTo( 168.83 );
  } );

  it( "still frames a place whose bounds happen to span the globe", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.PLACE,
      totalBounds: {
        swlat: -85, swlng: -180, nelat: 85, nelng: 180,
      },
    } );

    // getMapRegion caps the deltas, so this is the framed result, not the worldwide default
    expect( mapProps( ).initialRegion.latitudeDelta ).toBe( 89 );
    expect( mapProps( ).initialRegion.longitudeDelta ).toBe( 179 );
  } );

  describe( "applied searches", ( ) => {
    const savedArea = {
      swlat: 43, swlng: -97, nelat: 49, nelng: -89,
    };
    const savedAreaRegion = {
      latitude: 46,
      longitude: -93,
      latitudeDelta: 6,
      longitudeDelta: 8,
    };

    it( "moves the map to an area chosen somewhere else, like a saved search", ( ) => {
      const { rerender } = renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.WORLDWIDE,
        totalBounds: mockTotalBounds,
      } );
      animateToRegion.mockClear( );

      renderMapView( {
        appliedSearchCount: 1,
        placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
        mapAreaBounds: savedArea,
        totalBounds: mockTotalBounds,
        queryParams: { ...mockQueryParams, swlat: 43 },
      }, rerender );

      expect( animateToRegion ).toHaveBeenCalledWith( savedAreaRegion );
    } );

    it( "does not move the map back to an area the user just panned to", async ( ) => {
      const actor = userEvent.setup( );
      const onRedoSearchPress = jest.fn( );
      const { rerender } = renderMapView( { onRedoSearchPress } );
      act( ( ) => mapProps( ).onPanDrag( ) );
      await actor.press( screen.getByText( i18next.t( "REDO-SEARCH-IN-MAP-AREA" ) ) );
      animateToRegion.mockClear( );

      // the bounds the map reported come back around as the search's map area
      renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
        mapAreaBounds: onRedoSearchPress.mock.calls[0][0],
        queryParams: { ...mockQueryParams, swlat: 1 },
      }, rerender );

      expect( animateToRegion ).not.toHaveBeenCalled( );
    } );

    it( "moves the map back to a saved area even when it matches the last redo", async ( ) => {
      // Saved map area searches are made from the map's own redo, so their bounds equal
      // the bounds it reported. Panning away and applying one must still bring the map back.
      const actor = userEvent.setup( );
      const onRedoSearchPress = jest.fn( );
      const { rerender } = renderMapView( { onRedoSearchPress } );
      act( ( ) => mapProps( ).onPanDrag( ) );
      await actor.press( screen.getByText( i18next.t( "REDO-SEARCH-IN-MAP-AREA" ) ) );
      const reportedBounds = onRedoSearchPress.mock.calls[0][0];
      renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
        mapAreaBounds: reportedBounds,
      }, rerender );
      act( ( ) => mapProps( ).onPanDrag( ) );
      animateToRegion.mockClear( );

      renderMapView( {
        appliedSearchCount: 1,
        placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
        mapAreaBounds: reportedBounds,
      }, rerender );

      expect( animateToRegion ).toHaveBeenCalledWith( {
        latitude: 2,
        longitude: 3,
        latitudeDelta: 2,
        longitudeDelta: 2,
      } );
      expect( screen.queryByText( i18next.t( "REDO-SEARCH-IN-MAP-AREA" ) ) ).toBeNull( );
    } );

    it( "leaves a redo alone after an applied search", async ( ) => {
      const actor = userEvent.setup( );
      const onRedoSearchPress = jest.fn( );
      const { rerender } = renderMapView( {
        appliedSearchCount: 1,
        placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
        mapAreaBounds: savedArea,
        onRedoSearchPress,
      } );
      act( ( ) => mapProps( ).onPanDrag( ) );
      await actor.press( screen.getByText( i18next.t( "REDO-SEARCH-IN-MAP-AREA" ) ) );
      animateToRegion.mockClear( );

      renderMapView( {
        appliedSearchCount: 1,
        placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
        mapAreaBounds: onRedoSearchPress.mock.calls[0][0],
        onRedoSearchPress,
      }, rerender );

      expect( animateToRegion ).not.toHaveBeenCalled( );
    } );

    it( "re-frames a place search that is applied again after panning away", ( ) => {
      const { rerender } = renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.PLACE,
        totalBounds: mockTotalBounds,
      } );
      act( ( ) => mapProps( ).onPanDrag( ) );
      animateToRegion.mockClear( );

      renderMapView( {
        appliedSearchCount: 1,
        placeMode: EXPLORE_PLACE_MODE.PLACE,
        totalBounds: mockTotalBounds,
      }, rerender );

      expect( animateToRegion ).toHaveBeenCalledWith( mapProps( ).initialRegion );
      expect( screen.queryByText( i18next.t( "REDO-SEARCH-IN-MAP-AREA" ) ) ).toBeNull( );
    } );

    it( "re-frames a nearby search that is applied again after panning away", ( ) => {
      const nearbyCoords = { lat: 37.5, lng: -122.1, radius: 1 };
      const { rerender } = renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.NEARBY,
        nearbyCoords,
      } );
      act( ( ) => mapProps( ).onPanDrag( ) );
      animateToRegion.mockClear( );

      renderMapView( {
        appliedSearchCount: 1,
        placeMode: EXPLORE_PLACE_MODE.NEARBY,
        nearbyCoords,
      }, rerender );

      expect( animateToRegion ).toHaveBeenCalledWith( expect.objectContaining( {
        latitude: 37.5,
        longitude: -122.1,
        latitudeDelta: expect.closeTo( 2000 / 110996, 4 ),
      } ) );
    } );
  } );

  it( "keeps ignoring new result bounds while a map area stays up", ( ) => {
    const { rerender } = renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
      mapAreaBounds: mockTotalBounds,
    } );
    animateToRegion.mockClear( );

    // Results come back for the map area search
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
      mapAreaBounds: mockTotalBounds,
      totalBounds: {
        swlat: -80, swlng: -170, nelat: 80, nelng: 170,
      },
    }, rerender );

    expect( animateToRegion ).not.toHaveBeenCalled( );
  } );

  it( "restores the chosen area when the map remounts in map area mode", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
      mapAreaBounds: {
        swlat: 10, swlng: 20, nelat: 30, nelng: 40,
      },
    } );

    expect( mapProps( ).initialRegion ).toEqual( {
      latitude: 20,
      longitude: 30,
      latitudeDelta: 20,
      longitudeDelta: 20,
    } );
  } );

  it( "prefers the chosen area over loaded result bounds when the map remounts", ( ) => {
    renderMapView( {
      placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
      mapAreaBounds: {
        swlat: 10, swlng: 20, nelat: 30, nelng: 40,
      },
      totalBounds: {
        swlat: 12, swlng: 22, nelat: 14, nelng: 24,
      },
    } );

    expect( mapProps( ).initialRegion ).toEqual( {
      latitude: 20,
      longitude: 30,
      latitudeDelta: 20,
      longitudeDelta: 20,
    } );
  } );

  describe( "redo search in map area", ( ) => {
    const redoSearchButton = ( ) => screen.queryByText(
      i18next.t( "REDO-SEARCH-IN-MAP-AREA" ),
    );

    it( "hides the button until the user moves the map", ( ) => {
      renderMapView( );

      expect( redoSearchButton( ) ).toBeNull( );
    } );

    it( "shows the button once the user pans the map", ( ) => {
      renderMapView( );

      act( ( ) => mapProps( ).onPanDrag( ) );

      expect( redoSearchButton( ) ).toBeVisible( );
    } );

    it( "reports the visible bounds when the button is pressed", async ( ) => {
      const actor = userEvent.setup( );
      const onRedoSearchPress = jest.fn( );
      renderMapView( { onRedoSearchPress } );
      act( ( ) => mapProps( ).onPanDrag( ) );

      await actor.press( redoSearchButton( ) );

      expect( onRedoSearchPress ).toHaveBeenCalledWith( {
        swlat: 1,
        swlng: 2,
        nelat: 3,
        nelng: 4,
      } );
    } );

    it( "hides the button after it's pressed", async ( ) => {
      const actor = userEvent.setup( );
      renderMapView( { onRedoSearchPress: jest.fn( ) } );
      act( ( ) => mapProps( ).onPanDrag( ) );

      await actor.press( redoSearchButton( ) );

      expect( redoSearchButton( ) ).toBeNull( );
    } );

    it( "hides the button when a new search frames the map somewhere else", ( ) => {
      const { rerender } = renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.PLACE,
        totalBounds: mockTotalBounds,
      } );
      act( ( ) => mapProps( ).onPanDrag( ) );
      expect( redoSearchButton( ) ).toBeVisible( );

      renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.PLACE,
        totalBounds: {
          swlat: 43, swlng: -97, nelat: 49, nelng: -89,
        },
      }, rerender );

      expect( redoSearchButton( ) ).toBeNull( );
    } );

    it( "hides the button while a new search's bounds are still loading", ( ) => {
      const { rerender } = renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.PLACE,
        totalBounds: mockTotalBounds,
      } );
      act( ( ) => mapProps( ).onPanDrag( ) );

      renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.PLACE,
        totalBounds: undefined,
      }, rerender );

      expect( redoSearchButton( ) ).toBeNull( );
    } );

    it( "hides the button while the map waits for the user's location", ( ) => {
      const { rerender } = renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
        mapAreaBounds: mockTotalBounds,
      } );
      act( ( ) => mapProps( ).onPanDrag( ) );
      expect( redoSearchButton( ) ).toBeVisible( );

      renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.NEARBY,
        nearbyCoords: undefined,
      }, rerender );

      expect( redoSearchButton( ) ).toBeNull( );
    } );

    it( "hides the button when the search switches to nearby", ( ) => {
      const { rerender } = renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.PLACE,
        totalBounds: mockTotalBounds,
      } );
      act( ( ) => mapProps( ).onPanDrag( ) );

      renderMapView( {
        placeMode: EXPLORE_PLACE_MODE.NEARBY,
        nearbyCoords: { lat: 37.5, lng: -122.1, radius: 1 },
      }, rerender );

      expect( redoSearchButton( ) ).toBeNull( );
    } );
  } );

  describe( "returning to the Explore tab", ( ) => {
    const pannedRegion = {
      latitude: 46,
      longitude: -93,
      latitudeDelta: 6,
      longitudeDelta: 8,
    };
    const placeSearch = {
      placeMode: EXPLORE_PLACE_MODE.PLACE,
      totalBounds: mockTotalBounds,
      restoreView: true,
    };
    const redoSearchButton = ( ) => screen.queryByText(
      i18next.t( "REDO-SEARCH-IN-MAP-AREA" ),
    );

    // The user pans the map and leaves the tab, which unmounts it
    const panAndLeave = async ( props = placeSearch ) => {
      const { unmount } = renderMapView( props );
      act( ( ) => mapProps( ).onPanDrag( ) );
      await act( async ( ) => mapProps( ).onRegionChangeComplete( pannedRegion, {} ) );
      unmount( );
      animateToRegion.mockClear( );
    };

    beforeEach( ( ) => {
      useStore.setState( { exploreMapView: null } );
    } );

    it( "puts the map back where the user left it", async ( ) => {
      await panAndLeave( );

      renderMapView( placeSearch );

      expect( mapProps( ).initialRegion ).toEqual( pannedRegion );
      expect( animateToRegion ).not.toHaveBeenCalled( );
    } );

    it( "shows the redo button again if the user had panned away", async ( ) => {
      await panAndLeave( );

      renderMapView( placeSearch );

      expect( redoSearchButton( ) ).toBeVisible( );
    } );

    it( "stays put when redoing the search after coming back", async ( ) => {
      await panAndLeave( );
      const actor = userEvent.setup( );
      const RedoableMap = ( ) => {
        const [bounds, setBounds] = React.useState( null );
        const search = bounds
          ? {
            placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
            mapAreaBounds: bounds,
            queryParams: { ...mockQueryParams, ...bounds },
          }
          : { ...placeSearch, queryParams: mockQueryParams };
        return (
          <ExploreMapView
            appliedSearchCount={0}
            isLoading={false}
            restoreView
            onRedoSearchPress={setBounds}
            totalBounds={mockTotalBounds}
            // eslint-disable-next-line react/jsx-props-no-spreading
            {...search}
          />
        );
      };
      renderComponent( <RedoableMap /> );
      // The native map takes a moment to answer, during which this can render
      let answer;
      getMapBoundaries.mockImplementationOnce(
        ( ) => new Promise( resolve => { answer = resolve; } ),
      );

      await actor.press( redoSearchButton( ) );
      expect( animateToRegion ).not.toHaveBeenCalled( );
      await act( async ( ) => answer( {
        southWest: { latitude: 43, longitude: -97 },
        northEast: { latitude: 49, longitude: -89 },
      } ) );

      await waitFor( ( ) => expect( redoSearchButton( ) ).toBeNull( ) );
      expect( animateToRegion ).not.toHaveBeenCalled( );
    } );

    it( "still frames a new search after coming back", async ( ) => {
      await panAndLeave( );
      const { rerender } = renderMapView( placeSearch );

      renderMapView( {
        ...placeSearch,
        queryParams: { ...mockQueryParams, taxon_id: 7 },
        totalBounds: {
          swlat: 43, swlng: -97, nelat: 49, nelng: -89,
        },
      }, rerender );

      expect( animateToRegion ).toHaveBeenCalled( );
      expect( redoSearchButton( ) ).toBeNull( );
    } );

    it( "frames the search if it changed while the map was away", async ( ) => {
      await panAndLeave( );

      renderMapView( {
        ...placeSearch,
        queryParams: { ...mockQueryParams, taxon_id: 7 },
      } );

      expect( animateToRegion ).toHaveBeenCalled( );
    } );

    it( "does not restore the map for an Explore opened from elsewhere", async ( ) => {
      await panAndLeave( );

      renderMapView( { ...placeSearch, restoreView: false } );

      expect( mapProps( ).initialRegion ).not.toEqual( pannedRegion );
    } );

    describe( "coming from the Hotspots view", ( ) => {
      const hotspotsRegion = { ...pannedRegion, latitude: 37, longitude: -122 };
      const leaveHotspots = ( ) => useStore.setState( {
        hotspotsMapView: {
          region: hotspotsRegion,
          targetKey: mapTargetKey( mockQueryParams, 0 ),
          panned: true,
        },
      } );

      afterEach( ( ) => {
        useStore.setState( { hotspotsMapView: null } );
      } );

      it.each( [true, false] )(
        "opens where the Hotspots map was (restoreView: %s)",
        async restoreView => {
          await panAndLeave( );
          leaveHotspots( );

          renderMapView( { ...placeSearch, restoreView } );

          expect( mapProps( ).initialRegion ).toEqual( hotspotsRegion );
          expect( animateToRegion ).not.toHaveBeenCalled( );
          expect( redoSearchButton( ) ).toBeVisible( );
          expect( useStore.getState( ).hotspotsMapView ).toBeNull( );
          expect( useStore.getState( ).exploreMapView.region ).toEqual(
            restoreView
              ? hotspotsRegion
              : pannedRegion,
          );
        },
      );

      it( "ignores the Hotspots map's viewport for another search", async ( ) => {
        leaveHotspots( );

        renderMapView( {
          ...placeSearch,
          queryParams: { ...mockQueryParams, taxon_id: 7 },
        } );

        expect( mapProps( ).initialRegion ).not.toEqual( hotspotsRegion );
        expect( useStore.getState( ).hotspotsMapView ).not.toBeNull( );
      } );
    } );
  } );
} );
