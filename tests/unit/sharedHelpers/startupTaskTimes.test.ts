import type * as StartupTaskTimes from "sharedHelpers/startupTaskTimes";

const LAUNCHED_AT = 2_277_612_000;
let mockNow = 0;
let mockMarks: { startTime: number }[] = [];
jest.mock( "react-native-performance", ( ) => ( {
  __esModule: true,
  default: { now: ( ) => mockNow, getEntriesByName: ( ) => mockMarks },
} ) );

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

describe( "startupTaskTimes", ( ) => {
  let times: typeof StartupTaskTimes;

  beforeEach( ( ) => {
    mockNow = LAUNCHED_AT + 300;
    mockMarks = [{ startTime: LAUNCHED_AT }];
    mockInfoWithExtra.mockClear( );
    jest.isolateModules( ( ) => {
      times = jest.requireActual( "sharedHelpers/startupTaskTimes" );
    } );
  } );

  it( "logs the time each task blocks for, slowest first, once per launch", async ( ) => {
    times.timeStartupTask( "quick", ( ) => { mockNow += 5; } );
    await times.timeStartupTask( "slow", async ( ) => {
      mockNow += 80;
      await Promise.resolve( );
      // Waiting doesn't block, so what follows isn't counted
      mockNow += 1000;
    } );
    times.timeStartupTask( "instant", ( ) => undefined );
    times.logStartupTaskTimes( );
    times.logStartupTaskTimes( );

    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
    expect( mockInfoWithExtra ).toHaveBeenCalledWith( "perf_startup", {
      tasks: 3,
      blockedMs: 85,
      slowest: [
        { name: "slow", at: 305, blockedMs: 80 },
        { name: "quick", at: 300, blockedMs: 5 },
      ],
    } );
  } );

  it( "doesn't give a start time without the launch mark", ( ) => {
    mockMarks = [];
    times.timeStartupTask( "slow", ( ) => { mockNow += 80; } );
    times.logStartupTaskTimes( );
    expect( mockInfoWithExtra ).toHaveBeenCalledWith(
      "perf_startup",
      expect.objectContaining( { slowest: [{ name: "slow", at: "NA", blockedMs: 80 }] } ),
    );
  } );

  it( "counts a task that throws, and lets the error through", ( ) => {
    expect( ( ) => times.timeStartupTask( "broken", ( ) => {
      mockNow += 20;
      throw new Error( "broken" );
    } ) ).toThrow( "broken" );
    times.logStartupTaskTimes( );
    expect( mockInfoWithExtra ).toHaveBeenCalledWith(
      "perf_startup",
      expect.objectContaining( { blockedMs: 20 } ),
    );
  } );
} );
