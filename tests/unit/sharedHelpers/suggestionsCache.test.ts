import type * as SuggestionsCache from "sharedHelpers/suggestionsCache";

const mockStore = new Map<string, string | number | boolean>( );
const mockTrim = jest.fn( );

jest.mock( "react-native-mmkv", ( ) => ( {
  MMKV: function MockMMKV( ) {
    return {
      clearAll: ( ) => mockStore.clear( ),
      delete: ( key: string ) => mockStore.delete( key ),
      getBoolean: ( key: string ) => mockStore.get( key ),
      getString: ( key: string ) => mockStore.get( key ),
      set: ( key: string, value: string | number | boolean ) => mockStore.set( key, value ),
      trim: ( ) => mockTrim( ),
    };
  },
} ) );

describe( "compactSuggestionsCache", ( ) => {
  let getCachedSuggestions: typeof SuggestionsCache.getCachedSuggestions;
  let setCachedSuggestions: typeof SuggestionsCache.setCachedSuggestions;
  let compactSuggestionsCache: typeof SuggestionsCache.compactSuggestionsCache;

  beforeEach( ( ) => {
    mockStore.clear( );
    mockTrim.mockClear( );
    // jest.post-setup.js has already loaded the cache with the real MMKV
    jest.isolateModules( ( ) => {
      ( {
        getCachedSuggestions, setCachedSuggestions, compactSuggestionsCache,
      } = jest.requireActual( "sharedHelpers/suggestionsCache" ) );
    } );
  } );

  const photo = { id: 1, url: "https://example.com/square.jpg" };
  const taxon = { id: 3, name: "Aves", taxonPhotos: [{ photo }] };
  // As saved before results were compacted
  const bulkyTaxon = {
    ...taxon, taxon_photos: [{ photo, taxon: { id: 3 } }], listed_taxa: [{ id: 5 }],
  };

  it( "shrinks saved online results and leaves offline ones alone", ( ) => {
    setCachedSuggestions( "offline|a||", { results: [], commonAncestor: { taxon: bulkyTaxon } } );
    setCachedSuggestions( "online-a", {
      results: [{ combined_score: 90, taxon: bulkyTaxon }],
      common_ancestor: { combined_score: 95, taxon: bulkyTaxon },
    } );

    compactSuggestionsCache( );

    expect( getCachedSuggestions( "online-a" ) ).toEqual( {
      results: [{ combined_score: 90, taxon }],
      common_ancestor: { combined_score: 95, taxon },
    } );
    expect( getCachedSuggestions( "offline|a||" ) )
      .toEqual( { results: [], commonAncestor: { taxon: bulkyTaxon } } );
    expect( mockTrim ).toHaveBeenCalledTimes( 1 );
  } );

  it( "carries on past an entry it can't read", ( ) => {
    setCachedSuggestions( "online-a", { unexpected: true } );
    setCachedSuggestions( "online-b", { results: [{ taxon: bulkyTaxon }] } );
    compactSuggestionsCache( );
    expect( getCachedSuggestions( "online-b" ) ).toEqual( { results: [{ taxon }] } );
  } );

  it( "keeps the order entries are evicted in", ( ) => {
    setCachedSuggestions( "entry-0", { results: [] } );
    setCachedSuggestions( "entry-1", { results: [] } );
    compactSuggestionsCache( );
    for ( let i = 2; i <= 300; i += 1 ) setCachedSuggestions( `entry-${i}`, { results: [] } );
    expect( getCachedSuggestions( "entry-0" ) ).toBeUndefined( );
    expect( getCachedSuggestions( "entry-1" ) ).toBeDefined( );
  } );

  it( "runs only once", ( ) => {
    compactSuggestionsCache( );
    compactSuggestionsCache( );
    expect( mockTrim ).toHaveBeenCalledTimes( 1 );
  } );
} );
