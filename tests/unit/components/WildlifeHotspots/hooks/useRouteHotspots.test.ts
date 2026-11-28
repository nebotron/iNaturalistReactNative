import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react-native";
import { searchObservations } from "api/observations";
import { useRouteHotspots } from "components/WildlifeHotspots/hooks/useRouteHotspots";
import React from "react";
import { clearPersistedQueries, persistQueries } from "sharedHelpers/persistedQueries";

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  getJWT: jest.fn( ( ) => Promise.resolve( null ) ),
  isLoggedIn: jest.fn( ( ) => Promise.resolve( false ) ),
} ) );

// Like the app's, whose queries run offline too so the HTTP cache can answer
const makeQueryClient = ( ) => new QueryClient( {
  defaultOptions: { queries: { retry: false, networkMode: "offlineFirst" } },
} );
let queryClient = makeQueryClient( );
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

  describe( "offline", ( ) => {
    // As React Native's fetch fails offline
    const offlineFetch = jest.fn( ( ) => Promise.reject(
      new TypeError( "Network request failed" ),
    ) );

    beforeEach( ( ) => {
      clearPersistedQueries( );
      queryClient = makeQueryClient( );
    } );

    afterEach( ( ) => {
      onlineManager.setOnline( true );
      global.fetch = mockFetch as unknown as typeof fetch;
    } );

    it( "shows hotspots found before, after a restart, when they can't be fetched", async ( ) => {
      const stopPersisting = persistQueries( queryClient, { writeDelayMs: 0 } );
      const view = renderRouteHotspots( { routeStops: stops, filterParams: { taxon_id: 5 } } );
      await waitFor( ( ) => expect( view.result.current.routeCoords ).toEqual( stops ) );
      // Give the write its turn
      await new Promise( resolve => { setTimeout( resolve, 10 ); } );
      view.unmount( );
      stopPersisting( );

      // A restart, offline, with a request the HTTP cache can't answer
      queryClient = makeQueryClient( );
      onlineManager.setOnline( false );
      global.fetch = offlineFetch as unknown as typeof fetch;
      const { result } = renderRouteHotspots( {
        routeStops: stops, filterParams: { taxon_id: 5 },
      } );
      await waitFor( ( ) => expect( result.current.routeCoords ).toEqual( stops ) );
      expect( result.current.routeDurationSec ).toBe( 600 );
      expect( result.current.error ).toBeNull( );
    } );

    it( "says it couldn't load hotspots it has never found, rather than nothing", async ( ) => {
      onlineManager.setOnline( false );
      global.fetch = offlineFetch as unknown as typeof fetch;
      const { result } = renderRouteHotspots( {
        routeStops: stops, filterParams: { taxon_id: 6 },
      } );
      // After the first retry's delay, when it waits to be back online
      await waitFor(
        ( ) => expect( result.current.error ).toBe( "Failed to load hotspot data" ),
        { timeout: 5000 },
      );
      expect( result.current.loading ).toBe( false );
      expect( result.current.routeCoords ).toEqual( [] );
    } );
  } );
} );
