import { act, renderHook, waitFor } from "@testing-library/react-native";
import useTaxonSearch from "sharedHooks/useTaxonSearch";
import factory from "tests/factory";

const mockIconicTaxa = [
  factory( "LocalTaxon" ),
];

jest.mock( "sharedHooks/useIconicTaxa", ( ) => ( {
  __esModule: true,
  default: ( ) => mockIconicTaxa,
} ) );

const mockSearchTaxa = jest.fn( ( ) => Promise.resolve( [] ) );
jest.mock( "api/taxa", ( ) => ( {
  __esModule: true,
  searchTaxa: ( ...args ) => mockSearchTaxa( ...args ),
} ) );

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  __esModule: true,
  getJWT: jest.fn( ( ) => Promise.resolve( "jwt-token" ) ),
} ) );

const mockSaveChanged = jest.fn( );
jest.mock( "realmModels/Taxon", ( ) => ( {
  __esModule: true,
  default: {
    saveChanged: ( ...args ) => mockSaveChanged( ...args ),
    compileSearchableName: jest.fn( ( ) => "" ),
  },
} ) );

const mockRealmObjects = jest.fn( ( ) => [] );
const mockObjectForPrimaryKey = jest.fn( ( ) => null );
jest.mock( "providers/contexts", ( ) => {
  // A single, stable realm reference so the hook's memoized callbacks and
  // effects don't re-run on every render (which would loop indefinitely).
  const realm = {
    objects: ( ...args ) => mockRealmObjects( ...args ),
    objectForPrimaryKey: ( ...args ) => mockObjectForPrimaryKey( ...args ),
  };
  return {
    __esModule: true,
    RealmContext: {
      useRealm: ( ) => realm,
    },
  };
} );

describe( "useTaxonSearch", ( ) => {
  afterEach( ( ) => {
    jest.clearAllMocks( );
    mockObjectForPrimaryKey.mockReset( ).mockReturnValue( null );
  } );

  it( "should return iconic taxa by default", ( ) => {
    const { result } = renderHook( ( ) => useTaxonSearch( ) );
    const { taxa } = result.current;
    expect( taxa[0] ).toEqual( mockIconicTaxa[0] );
  } );

  it( "should search local Realm taxa when given a query", async ( ) => {
    renderHook( ( ) => useTaxonSearch( "foo" ) );
    await waitFor( ( ) => {
      expect( mockRealmObjects ).toHaveBeenCalledWith( "Taxon" );
    } );
  } );

  it( "should not search local taxa for an empty query", ( ) => {
    renderHook( ( ) => useTaxonSearch( "" ) );
    expect( mockRealmObjects ).not.toHaveBeenCalledWith( "Taxon" );
  } );

  it( "should automatically fetch remote taxa and save them to Realm", async ( ) => {
    mockSearchTaxa.mockResolvedValueOnce( [factory( "LocalTaxon" )] );
    renderHook( ( ) => useTaxonSearch( "foo" ) );
    await waitFor( ( ) => {
      expect( mockSaveChanged ).toHaveBeenCalled( );
    } );
    expect( mockSearchTaxa ).toHaveBeenCalledWith(
      { q: "foo" },
      expect.objectContaining( { api_token: "jwt-token" } ),
    );
  } );

  it( "shows the remote taxa from Realm", async ( ) => {
    const taxon = factory( "LocalTaxon" );
    mockObjectForPrimaryKey.mockImplementation( ( _type, id ) => ( id === taxon.id
      ? taxon
      : null ) );
    mockSearchTaxa.mockResolvedValueOnce( [taxon] );
    const { result } = renderHook( ( ) => useTaxonSearch( "foo" ) );
    await waitFor( ( ) => {
      expect( result.current.taxa.map( ( { id } ) => id ) ).toEqual( [taxon.id] );
    } );
  } );

  it( "should not fetch remote taxa for an empty query", async ( ) => {
    renderHook( ( ) => useTaxonSearch( "" ) );
    await act( async ( ) => {
      await new Promise( resolve => { setTimeout( resolve, 500 ); } );
    } );
    expect( mockSearchTaxa ).not.toHaveBeenCalled( );
  } );
} );
