import { act, renderHook, waitFor } from "@testing-library/react-native";
import { predictImage } from "sharedHelpers/mlModel";
import { clearSuggestionsCache } from "sharedHelpers/suggestionsCache";
import useOfflineSuggestions from "sharedHooks/useSuggestions/useOfflineSuggestions";

jest.mock( "sharedHelpers/mlModel", ( ) => ( {
  predictImage: jest.fn( ),
} ) );

const mockRealm = { objects: ( ) => ( { filtered: ( ) => [] } ) };
jest.mock( "providers/contexts", ( ) => ( {
  RealmContext: { useRealm: ( ) => mockRealm },
} ) );

const resultFor = id => ( {
  predictions: [{
    taxon_id: id, name: `taxon ${id}`, combined_score: 90, rank_level: 10, ancestor_ids: [id],
  }],
} );

const renderSuggestions = photoUri => {
  const onFetched = jest.fn( );
  const onFetchError = jest.fn( );
  const options = { onFetched, onFetchError, tryOfflineSuggestions: true };
  const view = renderHook(
    props => useOfflineSuggestions( props.photoUri, options ),
    { initialProps: { photoUri } },
  );
  const taxonIds = ( ) => view.result.current.offlineSuggestions.results.map( r => r.taxon.id );
  return {
    ...view, onFetched, onFetchError, taxonIds,
  };
};

describe( "useOfflineSuggestions", ( ) => {
  beforeEach( ( ) => {
    predictImage.mockReset( );
    clearSuggestionsCache( );
  } );

  it( "reports a failed prediction instead of throwing while rendering", async ( ) => {
    predictImage.mockRejectedValue( new Error( "file not accessible" ) );
    const { onFetchError, onFetched, taxonIds } = renderSuggestions( "file:///bad.jpg" );
    await waitFor( ( ) => expect( onFetchError ).toHaveBeenCalledWith( { isOnline: false } ) );
    expect( onFetched ).not.toHaveBeenCalled( );
    expect( taxonIds( ) ).toEqual( [] );
  } );

  it( "doesn't keep the previous photo's suggestions when the next one fails", async ( ) => {
    predictImage.mockResolvedValueOnce( resultFor( 1 ) );
    const { onFetchError, rerender, taxonIds } = renderSuggestions( "file:///good.jpg" );
    await waitFor( ( ) => expect( taxonIds( ) ).toEqual( [1] ) );

    predictImage.mockRejectedValueOnce( new Error( "file not accessible" ) );
    rerender( { photoUri: "file:///bad.jpg" } );
    await waitFor( ( ) => expect( onFetchError ).toHaveBeenCalled( ) );
    expect( taxonIds( ) ).toEqual( [] );
  } );

  it( "ignores a prediction that finishes after another photo is picked", async ( ) => {
    let finishFirst;
    predictImage
      .mockImplementationOnce( ( ) => new Promise( resolve => { finishFirst = resolve; } ) )
      .mockResolvedValueOnce( resultFor( 2 ) );
    const { onFetched, rerender, taxonIds } = renderSuggestions( "file:///first.jpg" );
    rerender( { photoUri: "file:///second.jpg" } );
    await waitFor( ( ) => expect( taxonIds( ) ).toEqual( [2] ) );

    await act( async ( ) => finishFirst( resultFor( 1 ) ) );
    expect( taxonIds( ) ).toEqual( [2] );
    expect( onFetched ).toHaveBeenCalledTimes( 1 );
  } );
} );
