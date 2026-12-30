import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react-native";
import { searchObservations } from "api/observations";
import { useRouteHotspots } from "components/WildlifeHotspots/hooks/useRouteHotspots";
import React from "react";
import fetchExpectedSpecies from "sharedHelpers/expectedSpecies";

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  getJWT: jest.fn( ( ) => Promise.resolve( null ) ),
  isLoggedIn: jest.fn( ( ) => Promise.resolve( false ) ),
} ) );
jest.mock( "api/observations", ( ) => ( { searchObservations: jest.fn( ) } ) );
jest.mock( "sharedHelpers/expectedSpecies", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );
const mockSearch = searchObservations as jest.Mock;
const mockExpected = fetchExpectedSpecies as jest.Mock;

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

const square = ( west: number, east: number, south = 39.8, north = 40.2 ) => [[
  [west, south], [west, north], [east, north], [east, south], [west, south],
]];
const land = ( name: string, access: string, rings: number[][][] ) => ( {
  attributes: { Unit_Nm: name, Mang_Name: "BLM", Pub_Access: access },
  geometry: { rings },
} );

let lands: object[] | null;
let localCount: ( longitude: number ) => number;

const mockFetch = jest.fn( async ( url: string ) => {
  const json = ( body: object ) => ( { ok: true, status: 200, json: async ( ) => body } );
  if ( url.includes( "PAD-US" ) ) {
    return lands
      ? json( { features: lands } )
      : { ok: false, status: 500 };
  }
  if ( url.includes( ".grid.json" ) ) return json( { data: {} } );
  const points = ( url.split( "/" ).pop( ) ?? "" ).split( "?" )[0].split( ";" )
    .map( pair => pair.split( "," ).map( Number ) );
  if ( url.includes( "/table/" ) ) {
    return json( {
      durations: points.map( a => points.map( b => Math.abs( a[0] - b[0] ) * 3600 ) ),
      destinations: points.map( location => ( { location } ) ),
    } );
  }
  return json( { routes: [{ duration: 3600, geometry: { coordinates: points } }] } );
} );

const search = async ( filterParams: Record<string, unknown> ) => {
  const client = new QueryClient( { defaultOptions: { queries: { retry: false } } } );
  const { result } = renderHook( ( ) => useRouteHotspots( stops, filterParams ), {
    wrapper: ( { children }: { children: React.ReactNode } ) => (
      React.createElement( QueryClientProvider, { client }, children )
    ),
  } );
  await waitFor( ( ) => expect( result.current.routeCoords ).toHaveLength( 2 ) );
  return result.current;
};

describe( "hotspot modes", ( ) => {
  beforeEach( ( ) => {
    global.fetch = mockFetch as unknown as typeof fetch;
    mockFetch.mockClear( );
    mockExpected.mockReset( );
    lands = [];
    localCount = ( ) => 0;
    mockSearch.mockImplementation( async ( { per_page: perPage, lng } ) => ( perPage === 0
      ? { total_results: localCount( lng ), results: [] }
      : { results: observations } ) );
  } );

  it( "looks nothing up without prediction", async ( ) => {
    const { hotspots, notice } = await search( {} );
    expect( hotspots.map( h => h.observationCount ) ).toEqual( [3, 1] );
    expect( notice ).toBeNull( );
    expect( mockExpected ).not.toHaveBeenCalled( );
    expect( mockFetch.mock.calls.some( ( [url] ) => url.includes( "PAD-US" ) ) ).toBe( false );
  } );

  it( "ranks by observations plus species predicted", async ( ) => {
    mockExpected.mockImplementation( async ( points: { longitude: number }[] ) => (
      points.map( p => ( p.longitude > -116.5
        ? 20
        : 5 ) )
    ) );
    const { hotspots } = await search( { hotspotMode: "model", taxon_id: "3,47126" } );
    expect( hotspots.map( h => [h.observationCount, h.expectedSpecies] ) )
      .toEqual( [[1, 20], [3, 5]] );
    expect( mockExpected.mock.calls[0][1] ).toEqual( [3, 47126] );
  } );

  it( "says so when there's no prediction for the filters", async ( ) => {
    mockExpected.mockResolvedValue( null );
    const { hotspots, notice } = await search( { hotspotMode: "model", taxon_id: 5 } );
    expect( hotspots.map( h => h.observationCount ) ).toEqual( [3, 1] );
    expect( notice ).toBe( "no_prediction" );
  } );

  it( "adds open public land with few observations between hotspots", async ( ) => {
    lands = [
      land( "Quiet Hills", "OA", square( -116.95, -116.85 ) ),
      land( "Busy Park", "OA", square( -116.6, -116.5 ) ),
      land( "Old Range", "OA", square( -116.4, -116.3 ) ),
      land( "Firing Range", "XA", square( -116.4, -116.3 ) ),
    ];
    localCount = longitude => ( longitude > -116.7
      ? 500
      : 7 );
    const { hotspots, notice } = await search( { hotspotMode: "publicLands", taxon_id: 3 } );
    expect( hotspots.map( h => h.publicLand?.name ?? h.observationCount ) )
      .toEqual( [3, "Quiet Hills", 1] );
    expect( hotspots[1].observationCount ).toBe( 7 );
    expect( hotspots[1].publicLand?.manager ).toBe( "Bureau of Land Management" );
    expect( hotspots[1].centerLongitude ).toBeGreaterThan( -116.95 );
    expect( hotspots[1].centerLongitude ).toBeLessThan( -116.85 );
    expect( notice ).toBeNull( );
  } );

  it( "doesn't suggest the hole in a piece of land", async ( ) => {
    lands = [land( "Ring", "OA", [
      ...square( -116.95, -116.05, 39.7, 40.3 ),
      ...square( -116.94, -116.06, 39.71, 40.29 ),
    ] )];
    const { hotspots } = await search( { hotspotMode: "publicLands" } );
    hotspots.filter( h => h.publicLand ).forEach( h => {
      const inHole = h.centerLongitude > -116.94 && h.centerLongitude < -116.06
        && h.centerLatitude > 39.71 && h.centerLatitude < 40.29;
      expect( inHole ).toBe( false );
    } );
  } );

  it( "keeps the hotspots when there's no public land or it can't be looked up", async ( ) => {
    const none = await search( { hotspotMode: "publicLands" } );
    expect( none.notice ).toBe( "no_public_land" );
    expect( none.hotspots ).toHaveLength( 2 );
    lands = null;
    const failed = await search( { hotspotMode: "publicLands" } );
    expect( failed.notice ).toBe( "public_land_failed" );
    expect( failed.hotspots ).toHaveLength( 2 );
    expect( failed.error ).toBeNull( );
  } );
} );
