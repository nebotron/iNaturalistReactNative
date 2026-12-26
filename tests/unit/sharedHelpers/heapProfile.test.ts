import { AppState } from "react-native";

const mockStored = new Map<string, number>( );
jest.mock( "react-native-mmkv", ( ) => ( {
  MMKV: jest.fn( ( ) => ( {
    set: ( key: string, value: number ) => mockStored.set( key, value ),
    getNumber: ( key: string ) => mockStored.get( key ),
  } ) ),
} ) );

const mockWarn = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: { extend: ( ) => ( { warn: ( ...args: unknown[] ) => mockWarn( ...args ) } ) },
} ) );

let mockHighWater: ( ( footprintMB: number ) => void ) | null = null;
let mockHeapMB = 100;
jest.mock( "sharedHelpers/memoryWatermark", ( ) => ( {
  jsHeap: ( ) => ( { heapMB: mockHeapMB, allocatedMB: mockHeapMB } ),
  memoryProfileContext: ( ) => ( { screen: "Explore" } ),
  setMemoryHighWaterListener: ( listener: ( footprintMB: number ) => void ) => {
    mockHighWater = listener;
  },
} ) );

const MINUTE = 60 * 1000;

const makeBinding = ( startJsResult = true ) => ( {
  startJs: jest.fn( ( ) => startJsResult ),
  stopJs: jest.fn( ( ) => true ),
  startNative: jest.fn( ( ) => true ),
  reportNative: jest.fn( ( ) => true ),
  census: jest.fn( ( ) => true ),
} );

type Binding = ReturnType<typeof makeBinding>;
const globals = global as { __inatHeapProfiler?: Binding; __DEV__: boolean };

describe( "heapProfile", ( ) => {
  let appStateListener: ( state: string ) => void;
  let start: ( ) => void;
  const wasDev = globals.__DEV__;

  beforeEach( ( ) => {
    jest.useFakeTimers( );
    globals.__DEV__ = false;
    mockHighWater = null;
    mockHeapMB = 100;
    mockWarn.mockClear( );
    jest.spyOn( AppState, "addEventListener" ).mockImplementation( ( _, listener ) => {
      appStateListener = listener as ( state: string ) => void;
      return { remove: jest.fn( ) } as ReturnType<typeof AppState.addEventListener>;
    } );
    Object.defineProperty( AppState, "currentState", { value: "active", configurable: true } );
    mockStored.clear( );
    jest.isolateModules( ( ) => {
      start = jest.requireActual( "sharedHelpers/heapProfile" ).default;
    } );
  } );

  afterEach( ( ) => {
    jest.useRealTimers( );
    globals.__DEV__ = wasDev;
    delete globals.__inatHeapProfiler;
  } );

  it( "samples the JS heap in windows, reporting both heaps at the end of each", ( ) => {
    const profiler = makeBinding( );
    globals.__inatHeapProfiler = profiler;
    start( );
    expect( profiler.startNative ).toHaveBeenCalledWith( 64, 300 );
    expect( profiler.startJs ).toHaveBeenCalledWith( 256 * 1024 );

    jest.advanceTimersByTime( 1 * MINUTE );
    expect( profiler.stopJs ).toHaveBeenCalledWith(
      expect.stringContaining( "\"window\"" ),
      false,
    );
    expect( profiler.reportNative ).toHaveBeenCalledWith(
      expect.stringContaining( "Explore" ),
      "window",
    );
    expect( profiler.startJs ).toHaveBeenCalledTimes( 1 );

    // Rests four hours before the next window
    jest.advanceTimersByTime( 239 * MINUTE );
    expect( profiler.startJs ).toHaveBeenCalledTimes( 1 );
    jest.advanceTimersByTime( 1 * MINUTE );
    expect( profiler.startJs ).toHaveBeenCalledTimes( 2 );
  } );

  it( "waits out the rest of the pause after a relaunch", ( ) => {
    const profiler = makeBinding( );
    globals.__inatHeapProfiler = profiler;
    mockStored.set( "windowEndedAt", Date.now( ) - 180 * MINUTE );
    start( );
    expect( profiler.startNative ).toHaveBeenCalledTimes( 1 );
    jest.advanceTimersByTime( 59 * MINUTE );
    expect( profiler.startJs ).not.toHaveBeenCalled( );
    jest.advanceTimersByTime( 1 * MINUTE );
    expect( profiler.startJs ).toHaveBeenCalledTimes( 1 );
    jest.advanceTimersByTime( 1 * MINUTE );
    expect( mockStored.get( "windowEndedAt" ) ).toBe( Date.now( ) );
  } );

  it( "starts at launch when the last window's time is in the future", ( ) => {
    const profiler = makeBinding( );
    globals.__inatHeapProfiler = profiler;
    mockStored.set( "windowEndedAt", Date.now( ) + 600 * MINUTE );
    start( );
    expect( profiler.startJs ).toHaveBeenCalledTimes( 1 );
  } );

  it( "ends a window on time while the app is inactive", ( ) => {
    const profiler = makeBinding( );
    globals.__inatHeapProfiler = profiler;
    start( );
    // Under the system photo picker, say
    Object.defineProperty( AppState, "currentState", { value: "inactive", configurable: true } );
    jest.advanceTimersByTime( 1 * MINUTE );
    expect( profiler.stopJs ).toHaveBeenCalledTimes( 1 );
    expect( profiler.stopJs ).toHaveBeenCalledWith(
      expect.stringContaining( "\"window\"" ),
      false,
    );
  } );

  it( "ends a window on backgrounding, after a full collection", ( ) => {
    const profiler = makeBinding( );
    globals.__inatHeapProfiler = profiler;
    start( );
    appStateListener( "background" );
    expect( profiler.stopJs ).toHaveBeenCalledWith(
      expect.stringContaining( "background" ),
      true,
    );
    // Nothing more to stop
    appStateListener( "background" );
    expect( profiler.stopJs ).toHaveBeenCalledTimes( 1 );
  } );

  it( "takes a census of a large JS heap once, on backgrounding", ( ) => {
    const profiler = makeBinding( );
    globals.__inatHeapProfiler = profiler;
    start( );
    appStateListener( "background" );
    expect( profiler.census ).not.toHaveBeenCalled( );

    mockHeapMB = 250;
    appStateListener( "active" );
    appStateListener( "background" );
    expect( profiler.census ).not.toHaveBeenCalled( );

    mockHeapMB = 320;
    appStateListener( "active" );
    appStateListener( "background" );
    expect( profiler.census ).toHaveBeenCalledTimes( 1 );
    expect( profiler.census ).toHaveBeenCalledWith( expect.stringContaining( "background" ) );
    appStateListener( "active" );
    appStateListener( "background" );
    expect( profiler.census ).toHaveBeenCalledTimes( 1 );
  } );

  it( "reports everything alive at a new high water, at most every half hour", ( ) => {
    const profiler = makeBinding( );
    globals.__inatHeapProfiler = profiler;
    start( );
    mockHighWater?.( 2048 );
    mockHighWater?.( 2560 );
    const allReports = ( ) => profiler.reportNative.mock.calls
      .filter( ( [, scope] ) => scope === "all" );
    expect( allReports( ) ).toHaveLength( 1 );
    jest.advanceTimersByTime( 30 * MINUTE );
    mockHighWater?.( 3072 );
    expect( allReports( ) ).toHaveLength( 2 );
  } );

  it( "stops trying the JS heap when Hermes can't sample it", ( ) => {
    const profiler = makeBinding( false );
    globals.__inatHeapProfiler = profiler;
    start( );
    jest.advanceTimersByTime( 600 * MINUTE );
    expect( profiler.startJs ).toHaveBeenCalledTimes( 1 );
    expect( profiler.stopJs ).not.toHaveBeenCalled( );
  } );

  it( "says so when the profiler isn't installed", ( ) => {
    start( );
    expect( mockWarn ).toHaveBeenCalledWith( "heap_profile_unavailable" );
  } );

  it( "doesn't run in development", ( ) => {
    const profiler = makeBinding( );
    globals.__inatHeapProfiler = profiler;
    globals.__DEV__ = true;
    start( );
    expect( profiler.startNative ).not.toHaveBeenCalled( );
    expect( profiler.startJs ).not.toHaveBeenCalled( );
  } );
} );
