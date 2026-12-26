import type * as StartupTaskTimes from "sharedHelpers/startupTaskTimes";

let mockNow = 0;
jest.mock( "react-native-performance", ( ) => ( {
  __esModule: true,
  default: { now: ( ) => mockNow },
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
    mockNow = 300;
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
