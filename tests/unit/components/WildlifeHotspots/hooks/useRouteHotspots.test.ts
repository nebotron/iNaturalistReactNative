import { act, renderHook } from "@testing-library/react-native";
import { searchObservations } from "api/observations";
import { useRouteHotspots } from "components/WildlifeHotspots/hooks/useRouteHotspots";
import { shouldFetchLatest } from "sharedHelpers/httpCache";

jest.mock( "api/observations", ( ) => ( {
  searchObservations: jest.fn( ( ) => Promise.resolve( { results: [] } ) ),
} ) );

jest.mock( "sharedHelpers/httpCache", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/httpCache" ),
  shouldFetchLatest: jest.fn( ( ) => false ),
} ) );

const stops = [
  { latitude: 37.77, longitude: -122.42 },
  { latitude: 37.8, longitude: -122.27 },
];

const mockFetch = jest.fn( ( url: string ) => Promise.resolve( {
  ok: true,
  json: ( ) => Promise.resolve( url.includes( "/table/" )
    ? { durations: [[0, 1], [1, 0]] }
    : {
      routes: [{
        duration: 600,
        // A straight line through the requested waypoints
        geometry: {
          coordinates: ( url.split( "/" ).pop( ) ?? "" ).split( "?" )[0].split( ";" )
            .map( pair => pair.split( "," ).map( Number ) ),
        },
      }],
    } ),
} ) );

describe( "useRouteHotspots", ( ) => {
  beforeAll( ( ) => {
    global.fetch = mockFetch as unknown as typeof fetch;
  } );

  // The HTTP cache answers a repeated request, so what matters is that the same
  // question is asked the same way, and asked cache-first
  it( "asks iNaturalist the same question for the same route", async ( ) => {
    const mockSearch = searchObservations as jest.Mock;
    const { result } = renderHook( ( ) => useRouteHotspots( ) );
    await act( async ( ) => {
      await result.current.findHotspots( stops, { taxon_id: 3 } );
    } );
    expect( mockSearch ).toHaveBeenCalledTimes( 1 );
    const [firstParams, firstOpts] = mockSearch.mock.calls[0];
    expect( firstOpts.signal ).toBeInstanceOf( AbortSignal );

    // A slightly different start a few meters away, and a setting that only
    // changes clustering, still ask the same question
    await act( async ( ) => {
      await result.current.findHotspots(
        [{ latitude: 37.77001, longitude: -122.42001 }, stops[1]],
        { taxon_id: 3, hotspotClusterRadiusKm: 3 },
      );
    } );
    expect( mockSearch.mock.calls[1][0] ).toEqual( firstParams );

    await act( async ( ) => {
      await result.current.findHotspots( stops, { taxon_id: 4 } );
    } );
    expect( mockSearch.mock.calls[2][0] ).not.toEqual( firstParams );
  } );

  // Like Explore's other views, a recent search shows what's cached at once,
  // however old, and then the latest from the network
  it( "fetches the latest after showing old cached results", async ( ) => {
    const mockSearch = searchObservations as jest.Mock;
    mockSearch.mockClear( );
    ( shouldFetchLatest as jest.Mock ).mockReturnValueOnce( true );
    const { result } = renderHook( ( ) => useRouteHotspots( ) );
    await act( async ( ) => {
      await result.current.findHotspots( stops, { taxon_id: 5 } );
    } );
    expect( mockSearch ).toHaveBeenCalledTimes( 2 );
    expect( mockSearch.mock.calls[1][0] ).toEqual( mockSearch.mock.calls[0][0] );
    expect( result.current.loading ).toBe( false );
  } );
} );
