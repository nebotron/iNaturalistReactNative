import type Realm from "realm";
import getCacheContents from "sharedHelpers/cacheContents";
import logStorageMetrics from "sharedHelpers/logStorageMetrics";
import getStorageMetrics from "sharedHelpers/storageMetrics";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      error: jest.fn( ),
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );
jest.mock( "sharedHelpers/storageMetrics", ( ) => ( {
  __esModule: true,
  default: jest.fn( async ( ) => ( { mmkvBytes: 1 } ) ),
} ) );
jest.mock( "sharedHelpers/cacheContents", ( ) => ( {
  __esModule: true,
  default: jest.fn( async ( ) => ( { audioClipsByKind: "{}" } ) ),
} ) );

jest.mock( "sharedHelpers/realmSpace", ( ) => ( {
  getRealmContents: ( ) => ( { realmRows: "{}" } ),
} ) );

const HOUR = 60 * 60 * 1000;
// The last run is remembered between tests, so each starts long after the one
// before it
let start = 1_900_000_000_000;

describe( "logStorageMetrics", ( ) => {
  let now: jest.SpyInstance;

  beforeEach( ( ) => {
    start += 1000 * HOUR;
    jest.clearAllMocks( );
    now = jest.spyOn( Date, "now" ).mockReturnValue( start );
  } );

  afterEach( ( ) => now.mockRestore( ) );

  it( "logs both measurements, then waits a day", async ( ) => {
    await logStorageMetrics( { path: "/default.realm" } as Realm );
    expect( getStorageMetrics ).toHaveBeenCalledWith( "/default.realm" );
    expect( mockInfoWithExtra ).toHaveBeenCalledWith( "storage_metrics", {
      mmkvBytes: 1,
      audioClipsByKind: "{}",
      realmRows: "{}",
    } );

    now.mockReturnValue( start + 23 * HOUR );
    await logStorageMetrics( );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );

    now.mockReturnValue( start + 24 * HOUR );
    await logStorageMetrics( );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 2 );
  } );

  it( "tries again the next time when nothing was logged", async ( ) => {
    jest.mocked( getCacheContents ).mockRejectedValueOnce( new Error( "unreadable" ) );
    await logStorageMetrics( );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );

    await logStorageMetrics( );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
  } );

  it( "doesn't start while a run is under way", async ( ) => {
    await Promise.all( [logStorageMetrics( ), logStorageMetrics( )] );
    expect( getStorageMetrics ).toHaveBeenCalledTimes( 1 );
  } );
} );
