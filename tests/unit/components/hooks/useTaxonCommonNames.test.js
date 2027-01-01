import { renderHook, waitFor } from "@testing-library/react-native";
import useTaxonCommonNames from "components/hooks/useTaxonCommonNames";

const mockRealm = {};
jest.mock( "providers/contexts", ( ) => ( {
  RealmContext: { useRealm: ( ) => mockRealm },
} ) );

const mockSaveChanged = jest.fn( );
jest.mock( "realmModels/Taxon", ( ) => ( {
  __esModule: true,
  default: { saveChanged: ( ...args ) => mockSaveChanged( ...args ) },
} ) );

let mockHasPermissions;
let mockData;
const mockUseAuthenticatedQuery = jest.fn( ( ) => ( { data: mockData } ) );
jest.mock( "sharedHooks", ( ) => ( {
  useLocationPermission: ( ) => ( { hasPermissions: mockHasPermissions } ),
  useAuthenticatedQuery: ( ...args ) => mockUseAuthenticatedQuery( ...args ),
} ) );

const mockFetchCoarseUserLocation = jest.fn( );
jest.mock( "sharedHelpers/fetchCoarseUserLocation", ( ) => ( {
  __esModule: true,
  default: ( ) => mockFetchCoarseUserLocation( ),
} ) );

const enabledKeys = ( ) => mockUseAuthenticatedQuery.mock.calls
  .filter( ( [, , options] ) => options.enabled )
  .map( ( [key] ) => JSON.stringify( key ) );

const location = ( latitude, longitude, accuracy ) => ( {
  latitude,
  longitude,
  positional_accuracy: accuracy,
  altitude: 12,
  altitudinal_accuracy: accuracy,
} );

describe( "useTaxonCommonNames", ( ) => {
  beforeEach( ( ) => {
    mockUseAuthenticatedQuery.mockClear( );
    mockFetchCoarseUserLocation.mockReset( );
    mockSaveChanged.mockClear( );
    mockData = undefined;
  } );

  it( "waits for the location instead of fetching species everywhere first", async ( ) => {
    mockHasPermissions = true;
    mockFetchCoarseUserLocation.mockResolvedValue( location( 37.7749, -122.4194, 65 ) );
    renderHook( ( ) => useTaxonCommonNames( ) );
    await waitFor( ( ) => {
      expect( enabledKeys( ).length ).toBeGreaterThan( 0 );
    } );
    expect( new Set( enabledKeys( ) ) ).toEqual(
      new Set( [JSON.stringify( ["fetchSpeciesCounts", 37.8, -122.4] )] ),
    );
  } );

  it( "keys nearby fixes with different accuracy the same", async ( ) => {
    mockHasPermissions = true;
    mockFetchCoarseUserLocation.mockResolvedValueOnce( location( 37.7749, -122.4194, 65 ) );
    renderHook( ( ) => useTaxonCommonNames( ) );
    await waitFor( ( ) => expect( enabledKeys( ).length ).toBeGreaterThan( 0 ) );
    const first = enabledKeys( )[0];
    mockUseAuthenticatedQuery.mockClear( );
    mockFetchCoarseUserLocation.mockResolvedValueOnce( location( 37.7801, -122.4102, 1414 ) );
    renderHook( ( ) => useTaxonCommonNames( ) );
    await waitFor( ( ) => expect( enabledKeys( ).length ).toBeGreaterThan( 0 ) );
    expect( enabledKeys( )[0] ).toEqual( first );
  } );

  it( "fetches species everywhere when there's no location permission", ( ) => {
    mockHasPermissions = false;
    renderHook( ( ) => useTaxonCommonNames( ) );
    expect( enabledKeys( ) ).toContain( JSON.stringify( ["fetchSpeciesCounts", null, null] ) );
    expect( mockFetchCoarseUserLocation ).not.toHaveBeenCalled( );
  } );

  it( "fetches species everywhere when the location can't be found", async ( ) => {
    mockHasPermissions = true;
    mockFetchCoarseUserLocation.mockResolvedValue( null );
    renderHook( ( ) => useTaxonCommonNames( ) );
    await waitFor( ( ) => {
      expect( enabledKeys( ) ).toContain( JSON.stringify( ["fetchSpeciesCounts", null, null] ) );
    } );
  } );

  it( "saves the taxa together, without any that have no id", ( ) => {
    mockHasPermissions = false;
    mockData = { results: [{ taxon: { id: 1 } }, { taxon: null }, { taxon: { id: 2 } }] };
    renderHook( ( ) => useTaxonCommonNames( ) );
    expect( mockSaveChanged ).toHaveBeenCalledTimes( 1 );
    expect( mockSaveChanged.mock.calls[0][0] ).toEqual( [{ id: 1 }, { id: 2 }] );
  } );
} );
