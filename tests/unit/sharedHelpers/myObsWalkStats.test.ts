import type * as Stats from "sharedHelpers/myObsWalkStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

// Loaded fresh, so each test starts with an empty window that sees the mock
let stats: typeof Stats;

const loggedByHook = ( ) => JSON.parse( mockInfoWithExtra.mock.calls[0][1].byHook );

describe( "myObsWalkStats", ( ) => {
  beforeEach( ( ) => {
    jest.isolateModules( ( ) => {
      stats = jest.requireActual<typeof Stats>( "sharedHelpers/myObsWalkStats" );
    } );
    mockInfoWithExtra.mockClear( );
  } );

  it( "tallies walks and change-set updates by hook", ( ) => {
    stats.recordMyObsWalk( "useLocalObservationIds", 40, 3000 );
    stats.recordMyObsWalk( "useLocalObservationIds", 10, 3001 );
    stats.recordMyObsUpdate( "useLocalObservationIds" );
    stats.recordMyObsWalk( "useObservationCounts", 5, 200 );
    stats.flushMyObsWalkStats( );

    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
    expect( mockInfoWithExtra.mock.calls[0][0] ).toBe( "perf_myobs_walk" );
    expect( loggedByHook( ) ).toEqual( {
      useLocalObservationIds: {
        walks: 2, ms: 50, maxMs: 40, updates: 1, maxItems: 3001,
      },
      useObservationCounts: {
        walks: 1, ms: 5, maxMs: 5, updates: 0, maxItems: 200,
      },
    } );
  } );

  it( "logs nothing for a window with nothing in it", ( ) => {
    stats.flushMyObsWalkStats( );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );
  } );

  it( "logs on its own once a minute has passed, and starts a new window", ( ) => {
    const start = Date.now( );
    stats.recordMyObsWalk( "useObservationCounts", 5, 10, start );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );

    stats.recordMyObsWalk( "useObservationCounts", 7, 10, start + 61000 );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
    expect( loggedByHook( ).useObservationCounts.walks ).toBe( 2 );

    stats.flushMyObsWalkStats( );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
  } );
} );
