import { renderHook, waitFor } from "@testing-library/react-native";
import useTaxonCommonNames from "components/hooks/useTaxonCommonNames";

const mockLocalTaxa = {};
const mockRealm = {
  isInTransaction: false,
  beginTransaction: jest.fn( ),
  commitTransaction: jest.fn( ),
  cancelTransaction: jest.fn( ),
  objectForPrimaryKey: ( type, id ) => mockLocalTaxa[id],
  create: jest.fn( ),
};
jest.mock( "providers/contexts", ( ) => ( {
  RealmContext: { useRealm: ( ) => mockRealm },
} ) );

jest.mock( "realmModels/Taxon", ( ) => ( {
  __esModule: true,
  default: {
    mapApiToRealm: taxon => taxon,
    forUpdate: taxon => taxon,
  },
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
    mockRealm.beginTransaction.mockClear( );
    mockRealm.create.mockClear( );
    mockData = undefined;
    Object.keys( mockLocalTaxa ).forEach( id => { delete mockLocalTaxa[id]; } );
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

  it( "saves only the taxa that need it, in one transaction", ( ) => {
    mockHasPermissions = false;
    const now = Date.now( );
    mockLocalTaxa[1] = { name: "Fresh", preferred_common_name: "fresh", _synced_at: now };
    const eightDaysAgo = now - 8 * 24 * 60 * 60 * 1000;
    mockLocalTaxa[2] = { name: "Stale", preferred_common_name: "stale", _synced_at: eightDaysAgo };
    mockLocalTaxa[3] = { name: "Unnamed", preferred_common_name: null, _synced_at: now };
    mockData = {
      results: [
        { taxon: { id: 1 } },
        { taxon: { id: 2 } },
        { taxon: { id: 3 } },
        { taxon: { id: 4 } },
        { taxon: null },
      ],
    };
    renderHook( ( ) => useTaxonCommonNames( ) );
    expect( mockRealm.beginTransaction ).toHaveBeenCalledTimes( 1 );
    expect( mockRealm.create.mock.calls.map( ( [, taxon] ) => taxon.id ) ).toEqual( [2, 3, 4] );
  } );

  it( "writes nothing when every taxon is up to date", ( ) => {
    mockHasPermissions = false;
    mockLocalTaxa[1] = { name: "Fresh", preferred_common_name: "fresh", _synced_at: Date.now( ) };
    mockData = { results: [{ taxon: { id: 1 } }] };
    renderHook( ( ) => useTaxonCommonNames( ) );
    expect( mockRealm.beginTransaction ).not.toHaveBeenCalled( );
  } );
} );
