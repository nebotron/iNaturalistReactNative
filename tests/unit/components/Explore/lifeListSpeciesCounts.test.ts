import { fetchTaxaObservationsCounts } from "api/taxa";
import {
  fetchSpeciesCounts,
  readSpeciesCounts,
} from "components/Explore/lifeListSpeciesCounts";

const mockStorage = new Map<string, string>( );
jest.mock( "stores/useStore", ( ) => ( {
  __esModule: true,
  zustandStorage: {
    setItem: ( key: string, value: string ) => mockStorage.set( key, value ),
    getItem: ( key: string ) => mockStorage.get( key ) ?? null,
  },
} ) );
jest.mock( "api/taxa", ( ) => ( {
  MAX_TAXA_PER_SEARCH: 500,
  fetchTaxaObservationsCounts: jest.fn( async ( ids: number[] ) => ids.map(
    id => ( { id, observations_count: id * 10 } ),
  ) ),
} ) );
jest.mock( "sharedHelpers/logging", ( ) => ( {
  withRequestTimeout: ( opts: unknown, request: ( o: unknown ) => unknown ) => request( opts ),
} ) );

const mockFetch = fetchTaxaObservationsCounts as jest.Mock;

describe( "life list species counts", ( ) => {
  beforeEach( ( ) => {
    mockStorage.clear( );
    mockFetch.mockClear( );
  } );

  it( "fetches the total for each species, 200 at a time", async ( ) => {
    const ids = Array.from( { length: 450 }, ( _, i ) => i + 1 );

    const counts = await fetchSpeciesCounts( ids );

    expect( mockFetch ).toHaveBeenCalledTimes( 3 );
    expect( mockFetch.mock.calls[0][0] ).toHaveLength( 200 );
    expect( counts.get( 7 ) ).toBe( 70 );
    expect( counts.size ).toBe( 450 );
  } );

  it( "takes a batch size, up to the API's 500", async ( ) => {
    const ids = Array.from( { length: 1200 }, ( _, i ) => i + 1 );

    await fetchSpeciesCounts( ids, { batchSize: 1000 } );

    expect( mockFetch ).toHaveBeenCalledTimes( 3 );
    expect( mockFetch.mock.calls[0][0] ).toHaveLength( 500 );
  } );

  it( "saves counts and doesn't refetch them", async ( ) => {
    await fetchSpeciesCounts( [1, 2] );
    mockFetch.mockClear( );

    const counts = await fetchSpeciesCounts( [1, 2, 3] );

    expect( mockFetch ).toHaveBeenCalledTimes( 1 );
    expect( mockFetch.mock.calls[0][0] ).toEqual( [3] );
    expect( counts.get( 1 ) ).toBe( 10 );
    expect( readSpeciesCounts( ).get( 3 ) ).toBe( 30 );
  } );

  it( "keeps what it has when a request fails", async ( ) => {
    await fetchSpeciesCounts( [1] );
    mockFetch.mockRejectedValueOnce( new Error( "offline" ) );

    const counts = await fetchSpeciesCounts( [2] );

    expect( counts.get( 1 ) ).toBe( 10 );
    expect( counts.has( 2 ) ).toBe( false );
  } );
} );
