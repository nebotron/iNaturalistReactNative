import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react-native";
import { searchObservations } from "api/observations";
import { useRouteHotspots } from "components/WildlifeHotspots/hooks/useRouteHotspots";
import React from "react";

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  getJWT: jest.fn( ( ) => Promise.resolve( null ) ),
  isLoggedIn: jest.fn( ( ) => Promise.resolve( false ) ),
} ) );

const queryClient = new QueryClient( { defaultOptions: { queries: { retry: false } } } );
const queryWrapper = ( { children }: { children: React.ReactNode } ) => (
  React.createElement( QueryClientProvider, { client: queryClient }, children )
);

jest.mock( "api/observations", ( ) => ( {
  searchObservations: jest.fn( ( ) => Promise.resolve( { results: [] } ) ),
} ) );

const stops = [
  { latitude: 37.77, longitude: -122.42 },
  { latitude: 37.8, longitude: -122.27 },
];

const coordsIn = ( url: string ) => ( url.split( "/" ).pop( ) ?? "" ).split( "?" )[0].split( ";" );

const mockFetch = jest.fn( ( url: string ) => Promise.resolve( {
  ok: true,
  json: ( ) => Promise.resolve( url.includes( "/table/" )
    ? {
      durations: coordsIn( url ).map( ( _from, i ) => coordsIn( url ).map( ( _to, j ) => (
        i === j
          ? 0
          : 60
      ) ) ),
    }
    : {
      routes: [{
        duration: 600,
        // A straight line through the requested waypoints
        geometry: {
          coordinates: coordsIn( url )
            .map( pair => pair.split( "," ).map( Number ) ),
        },
      }],
    } ),
} ) );

const mockPreferCached = new WeakSet<AbortSignal>( );
jest.mock( "sharedHelpers/httpCache", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/httpCache" ),
  preferCachedResponse: ( signal: AbortSignal ) => {
    mockPreferCached.add( signal );
    return signal;
  },
} ) );

const renderRouteHotspots = ( initialProps: {
  routeStops: typeof stops;
  filterParams: Record<string, unknown>;
} ) => renderHook(
  ( { routeStops, filterParams } ) => useRouteHotspots( routeStops, filterParams ),
  { initialProps, wrapper: queryWrapper },
);

describe( "useRouteHotspots", ( ) => {
  beforeAll( ( ) => {
    global.fetch = mockFetch as unknown as typeof fetch;
  } );

  // The HTTP cache answers a repeated request, so what matters is that the same
  // question is asked the same way, and asked cache-first
  it( "asks iNaturalist the same question for the same route", async ( ) => {
    const mockSearch = searchObservations as jest.Mock;
    const { result, rerender } = renderRouteHotspots( {
      routeStops: stops, filterParams: { taxon_id: 3 },
    } );
    await waitFor( ( ) => expect( mockSearch ).toHaveBeenCalledTimes( 1 ) );
    await waitFor( ( ) => expect( result.current.loading ).toBe( false ) );
    const [firstParams, firstOpts] = mockSearch.mock.calls[0];
    expect( mockPreferCached.has( firstOpts.signal ) ).toBe( true );

    // A slightly different start a few meters away, and a setting that only
    // changes clustering, still ask the same question
    rerender( {
      routeStops: [{ latitude: 37.77001, longitude: -122.42001 }, stops[1]],
      filterParams: { taxon_id: 3, hotspotClusterRadiusKm: 3 },
    } );
    await waitFor( ( ) => expect( mockSearch ).toHaveBeenCalledTimes( 2 ) );
    expect( mockSearch.mock.calls[1][0] ).toEqual( firstParams );

    rerender( { routeStops: stops, filterParams: { taxon_id: 4 } } );
    await waitFor( ( ) => expect( mockSearch ).toHaveBeenCalledTimes( 3 ) );
    expect( mockSearch.mock.calls[2][0] ).not.toEqual( firstParams );
  } );

  // A large padding setting pushed the box past the pole and the antimeridian,
  // and iNaturalist answered 422
  it( "keeps the search box within valid coordinates", async ( ) => {
    const mockSearch = searchObservations as jest.Mock;
    mockSearch.mockClear( );
    const { result } = renderRouteHotspots( {
      routeStops: [stops[0], stops[0]],
      filterParams: { hotspotBboxPaddingKm: 6000 },
    } );
    await waitFor( ( ) => expect( mockSearch ).toHaveBeenCalled( ) );
    await waitFor( ( ) => expect( result.current.loading ).toBe( false ) );
    const {
      swlat, swlng, nelat, nelng,
    } = mockSearch.mock.calls[0][0];
    expect( nelat ).toBe( 90 );
    expect( swlng ).toBe( -180 );
    expect( swlat ).toBeGreaterThanOrEqual( -90 );
    expect( nelng ).toBeLessThanOrEqual( 180 );
    expect( result.current.error ).toBeNull( );
  } );

  it( "gets driving times for a quiet roadside spot before busier ones far away", async ( ) => {
    const mockSearch = searchObservations as jest.Mock;
    mockSearch.mockClear( );
    mockFetch.mockClear( );
    const observation = ( id: string, latitude: number, longitude: number, day: number ) => ( {
      uuid: `${id}-${day}`,
      geojson: { coordinates: [longitude, latitude] },
      observed_on: `2026-01-0${day}`,
      taxon: { id: 1, name: "Aves" },
    } );
    // 99 places with two observations each, over 50 km north of the route
    const farAway = Array.from( { length: 99 }, ( _, i ) => [1, 2].map(
      day => observation(
        `far${i}`,
        38.3 + Math.floor( i / 10 ) * 0.05,
        -122.6 + ( i % 10 ) * 0.05,
        day,
      ),
    ) ).flat( );
    // Halfway along the route
    const roadside = observation( "roadside", 37.785, -122.345, 1 );
    mockSearch.mockResolvedValueOnce( { results: [...farAway, roadside] } );

    const { result } = renderRouteHotspots( {
      routeStops: stops, filterParams: { taxon_id: 5 },
    } );
    await waitFor( ( ) => expect( mockSearch ).toHaveBeenCalled( ) );
    await waitFor( ( ) => expect( result.current.loading ).toBe( false ) );

    const tableUrls = mockFetch.mock.calls.map( ( [url] ) => url )
      .filter( url => url.includes( "/table/" ) );
    // 98 candidates and the two stops fit in one request
    expect( tableUrls ).toHaveLength( 1 );
    const coords = coordsIn( tableUrls[0] );
    expect( coords ).toHaveLength( 100 );
    expect( coords ).toContain( "-122.34500,37.78500" );
    expect( result.current.error ).toBeNull( );
    expect( result.current.hotspots ).toHaveLength( 10 );
  } );
} );
