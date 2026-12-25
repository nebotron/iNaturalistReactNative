import {
  clearRetiredLifeListCaches,
  lifeListCacheKey,
  readCachedLifeList,
  syncLifeList,
} from "components/Explore/lifeListCache";

const mockStorage = new Map<string, string>( );
jest.mock( "stores/useStore", ( ) => ( {
  __esModule: true,
  zustandStorage: {
    setItem: ( key: string, value: string ) => mockStorage.set( key, value ),
    getItem: ( key: string ) => mockStorage.get( key ) ?? null,
    removeItem: ( key: string ) => mockStorage.delete( key ),
    getAllKeys: ( ) => [...mockStorage.keys( )],
  },
} ) );
jest.mock( "api/observations", ( ) => ( {
  searchObservations: jest.fn( async ( ) => ( { results: [] } ) ),
} ) );
jest.mock( "components/LifeList/LiferGridItem", ( ) => ( {
  fetchMissingDisplayData: jest.fn( async ( ) => undefined ),
  toLifer: jest.fn( ),
} ) );
jest.mock( "sharedHelpers/logging", ( ) => ( {
  withRequestTimeout: ( opts: unknown, request: ( o: unknown ) => unknown ) => request( opts ),
} ) );

const INDEX_KEY = "exploreLifeList-v1-index";
const V2_KEY = "exploreLifeList-v2-[[\"user_id\",1]]";

describe( "life list cache", ( ) => {
  beforeEach( ( ) => mockStorage.clear( ) );

  it( "drops caches from an earlier key version from the index", async ( ) => {
    mockStorage.set( INDEX_KEY, JSON.stringify( [V2_KEY] ) );

    await syncLifeList( { user_id: 1 }, { api_token: null } );

    const key = lifeListCacheKey( { user_id: 1 } );
    expect( mockStorage.has( key ) ).toBe( true );
    expect( JSON.parse( mockStorage.get( INDEX_KEY ) as string ) ).toEqual( [key] );
  } );

  it( "parses the cache once for showing it and then syncing it", async ( ) => {
    const key = lifeListCacheKey( { user_id: 1 } );
    const lifer = { uuid: "a", speciesId: 5, observed_on: "2026-01-01" };
    const cache = JSON.stringify( {
      entries: [["a", 5, "2026-01-01"]], display: { a: lifer }, lastSync: null,
    } );
    mockStorage.set( key, cache );
    const parse = jest.spyOn( JSON, "parse" );
    const parses = ( ) => parse.mock.calls.filter( ( [text] ) => text === cache ).length;

    expect( readCachedLifeList( key, true ) ).toEqual( [lifer] );
    expect( await syncLifeList( { user_id: 1 }, { api_token: null } ) ).toEqual( [lifer] );
    expect( parses( ) ).toBe( 1 );
    parse.mockRestore( );

    // Only the sync right after takes over what was read
    mockStorage.delete( key );
    expect( await syncLifeList( { user_id: 1 }, { api_token: null } ) ).toEqual( [] );
  } );

  it( "removes earlier caches at startup, and nothing else", async ( ) => {
    await syncLifeList( { user_id: 1 }, { api_token: null } );
    const current = lifeListCacheKey( { user_id: 1 } );
    mockStorage.set( V2_KEY, "{}" );
    mockStorage.set( "liferDisplay-v2-1", "{}" );
    mockStorage.set( "persisted-zustand.layout", "{}" );

    clearRetiredLifeListCaches( );

    expect( [...mockStorage.keys( )].sort( ) ).toEqual(
      [INDEX_KEY, current, "persisted-zustand.layout"].sort( ),
    );
  } );

  it( "keeps the ten most recent current caches", async ( ) => {
    for ( let i = 0; i < 11; i += 1 ) {
      // eslint-disable-next-line no-await-in-loop
      await syncLifeList( { user_id: i }, { api_token: null } );
    }
    expect( mockStorage.has( lifeListCacheKey( { user_id: 0 } ) ) ).toBe( false );
    expect( mockStorage.has( lifeListCacheKey( { user_id: 10 } ) ) ).toBe( true );
    expect( JSON.parse( mockStorage.get( INDEX_KEY ) as string ) ).toHaveLength( 10 );
  } );
} );
