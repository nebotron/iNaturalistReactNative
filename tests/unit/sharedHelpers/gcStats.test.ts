import type * as GcStats from "sharedHelpers/gcStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

const mockHermesStats = jest.fn( );
jest.mock( "sharedHelpers/memoryWatermark", ( ) => ( {
  hermesStats: ( ) => mockHermesStats( ),
} ) );

const MB = 1048576;
const totals = ( gcs: number ) => ( {
  js_numGCs: gcs,
  js_gcTime: gcs * 0.004,
  js_gcCPUTime: gcs * 0.005,
  js_totalAllocatedBytes: gcs * 3 * MB,
  js_heapSize: 200 * MB,
  js_allocatedBytes: 140 * MB,
} );

describe( "gcStats", ( ) => {
  let stats: typeof GcStats;

  beforeEach( ( ) => {
    mockInfoWithExtra.mockClear( );
    jest.isolateModules( ( ) => {
      stats = jest.requireActual<typeof GcStats>( "sharedHelpers/gcStats" );
    } );
  } );

  it( "logs what collections cost since the last line", ( ) => {
    mockHermesStats.mockReturnValue( totals( 100 ) );
    stats.logGcStats( 0 );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );

    mockHermesStats.mockReturnValue( totals( 350 ) );
    stats.logGcStats( 600_000 );
    expect( mockInfoWithExtra ).toHaveBeenCalledWith( "perf_gc", {
      windowSec: 600,
      gcs: 250,
      pauseMs: 1000,
      meanPauseMs: 4,
      cpuMs: 1250,
      allocatedMB: 750,
      heapMB: 200,
      liveMB: 140,
    } );
  } );

  it( "logs nothing without a collection, or without Hermes", ( ) => {
    mockHermesStats.mockReturnValue( totals( 100 ) );
    stats.logGcStats( 0 );
    stats.logGcStats( 600_000 );
    mockHermesStats.mockReturnValue( null );
    stats.logGcStats( 1_200_000 );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );
  } );
} );
