import type * as SuggestionsCache from "sharedHelpers/suggestionsCache";

const mockStore = new Map<string, string | number>( );
const mockTrim = jest.fn( );

jest.mock( "react-native-mmkv", ( ) => ( {
  MMKV: function MockMMKV( ) {
    return {
      clearAll: ( ) => mockStore.clear( ),
      delete: ( key: string ) => mockStore.delete( key ),
      getAllKeys: ( ) => [...mockStore.keys( )],
      getNumber: ( key: string ) => mockStore.get( key ),
      getString: ( key: string ) => mockStore.get( key ),
      set: ( key: string, value: string | number ) => mockStore.set( key, value ),
      trim: ( ) => mockTrim( ),
    };
  },
} ) );

const DAY_MS = 24 * 60 * 60 * 1000;
// An entry an earlier version saved without listing it in the index
const addOrphan = ( key: string ) => mockStore.set( key, JSON.stringify( { results: [] } ) );

describe( "sweepSuggestionsCache", ( ) => {
  let getCachedSuggestions: typeof SuggestionsCache.getCachedSuggestions;
  let setCachedSuggestions: typeof SuggestionsCache.setCachedSuggestions;
  let sweepSuggestionsCache: typeof SuggestionsCache.sweepSuggestionsCache;

  beforeEach( ( ) => {
    mockStore.clear( );
    mockTrim.mockClear( );
    // jest.post-setup.js has already loaded the cache with the real MMKV
    jest.isolateModules( ( ) => {
      ( {
        getCachedSuggestions, setCachedSuggestions, sweepSuggestionsCache,
      } = jest.requireActual( "sharedHelpers/suggestionsCache" ) );
    } );
  } );
  afterEach( ( ) => jest.restoreAllMocks( ) );

  it( "deletes entries missing from the index and keeps the rest", ( ) => {
    setCachedSuggestions( "offline|a||", { results: [1] } );
    setCachedSuggestions( "online-a", { results: [2] } );
    addOrphan( "orphan" );

    sweepSuggestionsCache( );

    expect( getCachedSuggestions( "orphan" ) ).toBeUndefined( );
    expect( getCachedSuggestions( "offline|a||" ) ).toEqual( { results: [1] } );
    expect( getCachedSuggestions( "online-a" ) ).toEqual( { results: [2] } );
    expect( mockTrim ).toHaveBeenCalledTimes( 1 );
  } );

  it( "leaves the file alone when nothing was orphaned", ( ) => {
    setCachedSuggestions( "online-a", { results: [2] } );
    sweepSuggestionsCache( );
    expect( mockTrim ).not.toHaveBeenCalled( );
  } );

  it( "still evicts the oldest entry after a sweep", ( ) => {
    setCachedSuggestions( "entry-0", 0 );
    sweepSuggestionsCache( );
    for ( let i = 1; i <= 300; i += 1 ) setCachedSuggestions( `entry-${i}`, i );
    expect( getCachedSuggestions( "entry-0" ) ).toBeUndefined( );
    expect( getCachedSuggestions( "entry-1" ) ).toBe( 1 );
  } );

  it( "runs at most once a day", ( ) => {
    const start = Date.now( );
    const now = jest.spyOn( Date, "now" ).mockReturnValue( start );
    sweepSuggestionsCache( );
    addOrphan( "orphan" );

    now.mockReturnValue( start + DAY_MS - 1 );
    sweepSuggestionsCache( );
    expect( getCachedSuggestions( "orphan" ) ).toBeDefined( );

    now.mockReturnValue( start + DAY_MS );
    sweepSuggestionsCache( );
    expect( getCachedSuggestions( "orphan" ) ).toBeUndefined( );
  } );
} );
