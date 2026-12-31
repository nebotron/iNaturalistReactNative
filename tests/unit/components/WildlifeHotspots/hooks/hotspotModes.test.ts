import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react-native";
import { searchObservations } from "api/observations";
import { useRouteHotspots } from "components/WildlifeHotspots/hooks/useRouteHotspots";
import React from "react";
import { fetchHabitatWeights, fetchSuitedShares } from "sharedHelpers/speciesHabitats";

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  getJWT: jest.fn( ( ) => Promise.resolve( null ) ),
  isLoggedIn: jest.fn( ( ) => Promise.resolve( false ) ),
} ) );
jest.mock( "api/observations", ( ) => ( { searchObservations: jest.fn( ) } ) );
jest.mock( "sharedHelpers/speciesHabitats", ( ) => ( {
  HABITATS_AVAILABLE: true,
  fetchHabitatWeights: jest.fn( ),
  fetchSuitedShares: jest.fn( ),
} ) );
const mockSearch = searchObservations as jest.Mock;
const mockWeights = fetchHabitatWeights as jest.Mock;
const mockShares = fetchSuitedShares as jest.Mock;

// Due east along 40°N, with 3 observations at one place and 1 at another
const stops = [{ latitude: 40, longitude: -117 }, { latitude: 40, longitude: -116 }];
const observationAt = ( id: number, longitude: number ) => ( {
  uuid: `obs-${id}`,
  geojson: { coordinates: [longitude, 40] },
  observed_on: "2026-05-01",
  taxon: { id, name: `Species ${id}` },
} );
const observations = [
  observationAt( 1, -116.8 ),
  observationAt( 2, -116.8 ),
  observationAt( 3, -116.8 ),
  observationAt( 4, -116.2 ),
];

// How many observations of anything there are at each longitude, or null to fail
let visited: Record<number, number> | null;
// Between these longitudes, the only places with no observations of anything
let empty: [number, number] | null;
// Moves a point to the nearest road
let toRoad: ( point: number[] ) => number[];

// Every square of a map tile with something recorded in it
const recordedSquares = ( url: string ) => {
  const [z, x, y] = url.split( "/grid/" )[1].split( "." )[0].split( "/" ).map( Number );
  const size = 2 ** z * 32;
  return Object.fromEntries( Array.from( { length: 32 * 32 }, ( _, i ) => {
    const row = y * 32 + Math.floor( i / 32 ) + 0.5;
    return [`square-${i}`, {
      longitude: ( ( x * 32 + ( i % 32 ) + 0.5 ) / size ) * 360 - 180,
      latitude: ( Math.atan( Math.sinh( Math.PI * ( 1 - ( 2 * row ) / size ) ) ) * 180 ) / Math.PI,
      cellCount: 1,
    }] as const;
  } ).filter( ( [, { longitude }] ) => (
    !empty || longitude < empty[0] || longitude > empty[1]
  ) ) );
};

const mockFetch = jest.fn( async ( url: string ) => {
  const json = ( body: object ) => ( { ok: true, status: 200, json: async ( ) => body } );
  if ( url.includes( ".grid.json" ) ) {
    return visited
      ? json( {
        data: {
          // First, as only the first count of a square is used
          ...Object.fromEntries( Object.entries( visited ).map( ( [longitude, cellCount] ) => [
            longitude, { latitude: 40, longitude: Number( longitude ), cellCount },
          ] ) ),
          ...recordedSquares( url ),
        },
      } )
      : { ok: false, status: 500 };
  }
  const points = ( url.split( "/" ).pop( ) ?? "" ).split( "?" )[0].split( ";" )
    .map( pair => pair.split( "," ).map( Number ) );
  if ( url.includes( "/table/" ) ) {
    return json( {
      durations: points.map( a => points.map( b => Math.abs( a[0] - b[0] ) * 3600 ) ),
      destinations: points.map( point => ( { location: toRoad( point ) } ) ),
    } );
  }
  // A point every 0.02°, as a real route has them close together
  const coordinates = Array.from( { length: 51 }, ( _, i ) => [-117 + i / 50, 40] );
  return json( { routes: [{ duration: 3600, geometry: { coordinates } }] } );
} );

const search = async ( filterParams: Record<string, unknown> ) => {
  const client = new QueryClient( { defaultOptions: { queries: { retry: false } } } );
  const { result } = renderHook( ( ) => useRouteHotspots( stops, filterParams ), {
    wrapper: ( { children }: { children: React.ReactNode } ) => (
      React.createElement( QueryClientProvider, { client }, children )
    ),
  } );
  await waitFor( ( ) => expect( result.current.routeCoords ).toHaveLength( 51 ) );
  return result.current;
};

const names = ( species?: { name: string }[] ) => species?.map( ( { name } ) => name );

describe( "hotspot modes", ( ) => {
  beforeEach( ( ) => {
    global.fetch = mockFetch as unknown as typeof fetch;
    mockFetch.mockClear( );
    visited = {};
    empty = null;
    toRoad = point => point;
    mockWeights.mockReset( );
    mockWeights.mockImplementation( async ( ids: number[] ) => (
      new Map( ids.map( id => [id, [id]] ) )
    ) );
    mockShares.mockReset( );
    mockShares.mockImplementation( async ( _place, _radius, weights ) => (
      weights.map( ( ) => 1 )
    ) );
    mockSearch.mockResolvedValue( { results: observations } );
  } );

  it( "looks nothing up for actual species only", async ( ) => {
    const { hotspots, notice } = await search( {} );
    expect( hotspots.map( h => h.observationCount ) ).toEqual( [3, 1] );
    expect( hotspots.some( h => h.predictedSpecies ) ).toBe( false );
    expect( notice ).toBeNull( );
    expect( mockWeights ).not.toHaveBeenCalled( );
    expect( mockFetch.mock.calls.some( ( [url] ) => url.includes( "grid.json" ) ) ).toBe( false );
  } );

  it( "suggests visited places the search found nothing at, for named species", async ( ) => {
    // One is where species were recorded, and one has too few observations
    visited = { [-116.8]: 900, [-116.5]: 400, [-116.4]: 5 };
    const { hotspots, notice } = await search( { hotspotMode: "model" } );
    expect( notice ).toBeNull( );
    const added = hotspots.filter( h => h.observationCount === 0 );
    expect( added ).toHaveLength( 1 );
    expect( added[0].centerLongitude ).toBeCloseTo( -116.5, 1 );
    expect( added[0].predictedSpecies ).toHaveLength( 3 );
    expect( added[0].topSpecies ).toEqual( added[0].predictedSpecies );
    expect( added[0].topSpecies.every( ( { count } ) => count === 0 ) ).toBe( true );
  } );

  it( "suggests places where nobody has recorded anything, where a road crosses", async ( ) => {
    empty = [-116.6, -116.4];
    const roadLatitude = 40.001;
    toRoad = ( [longitude, latitude] ) => ( Math.abs( latitude - roadLatitude ) < 0.02
      ? [longitude, roadLatitude]
      : [longitude, 45] );
    const { hotspots } = await search( { hotspotMode: "model" } );
    const added = hotspots.filter( h => h.isUnrecorded );
    expect( added.length ).toBeGreaterThan( 0 );
    expect( added.length ).toBeLessThanOrEqual( 5 );
    added.forEach( h => {
      expect( h.centerLatitude ).toBe( roadLatitude );
      expect( h.centerLongitude ).toBeGreaterThan( -116.6 );
      expect( h.centerLongitude ).toBeLessThan( -116.4 );
      expect( h.topSpecies ).toHaveLength( 3 );
      // Within one square, so nothing recorded is in it
      expect( h.area.radiusKm ).toBeLessThan( 1 );
    } );

    // No road near any of them
    toRoad = ( [longitude] ) => [longitude, 45];
    const roadless = await search( { hotspotMode: "model" } );
    expect( roadless.hotspots.some( h => h.isUnrecorded ) ).toBe( false );
  } );

  it( "keeps room for them among visited places", async ( ) => {
    empty = [-116.65, -116.3];
    visited = {
      [-116.99]: 900, [-116.92]: 900, [-116.74]: 900, [-116.1]: 900, [-116.02]: 900,
    };
    const { hotspots } = await search( { hotspotMode: "model" } );
    expect( hotspots.filter( h => h.observationCount === 0 ) ).toHaveLength( 5 );
    expect( hotspots.filter( h => h.isUnrecorded ).length ).toBeGreaterThanOrEqual( 3 );
  } );

  it( "mentions predictions only where they matter, after species recorded", async ( ) => {
    const { hotspots } = await search( { hotspotMode: "model" } );
    const [full, sparse] = [3, 1].map( n => hotspots.find( h => h.observationCount === n ) );
    expect( full?.predictedSpecies ).toBeUndefined( );
    expect( names( full?.topSpecies ) ).toEqual( ["Species 1", "Species 2", "Species 3"] );
    expect( names( sparse?.predictedSpecies ) ).toEqual( ["Species 1", "Species 2", "Species 3"] );
    expect( names( sparse?.topSpecies ) ).toEqual( ["Species 4", "Species 1", "Species 2"] );
  } );

  it( "doesn't predict species where the habitat doesn't suit them", async ( ) => {
    visited = { [-116.5]: 400 };
    mockShares.mockImplementation( async ( _place, _radius, weights: number[][] ) => (
      weights.map( ( [id] ) => ( id === 2
        ? 1
        : 0 ) )
    ) );
    const { hotspots } = await search( { hotspotMode: "model" } );
    expect( names( hotspots.find( h => h.observationCount === 0 )?.topSpecies ) )
      .toEqual( ["Species 2"] );
    mockShares.mockImplementation( async ( _place, _radius, weights ) => weights.map( ( ) => 0 ) );
    const none = await search( { hotspotMode: "model" } );
    expect( none.hotspots.map( h => h.observationCount ) ).toEqual( [3, 1] );
  } );

  it( "suggests at most 5 new places", async ( ) => {
    visited = Object.fromEntries( Array.from( { length: 9 }, ( _, i ) => [-116.7 + i / 20, 99] ) );
    const { hotspots } = await search( { hotspotMode: "model" } );
    expect( hotspots.filter( h => h.observationCount === 0 ) ).toHaveLength( 5 );
    expect( hotspots.filter( h => h.observationCount > 0 ) ).toHaveLength( 2 );
  } );

  it( "keeps the recorded hotspots when nothing can be predicted", async ( ) => {
    mockWeights.mockResolvedValue( new Map( ) );
    const unknown = await search( { hotspotMode: "model" } );
    expect( unknown.notice ).toBe( "no_prediction" );
    expect( unknown.hotspots.map( h => h.observationCount ) ).toEqual( [3, 1] );

    mockWeights.mockResolvedValue( new Map( [[1, [1]]] ) );
    mockShares.mockRejectedValue( new Error( "offline" ) );
    visited = null;
    const failed = await search( { hotspotMode: "model" } );
    expect( failed.notice ).toBe( "prediction_failed" );
    expect( failed.hotspots.map( h => h.observationCount ) ).toEqual( [3, 1] );
    expect( failed.hotspots.some( h => h.predictedSpecies ) ).toBe( false );
    expect( failed.error ).toBeNull( );
  } );
} );
