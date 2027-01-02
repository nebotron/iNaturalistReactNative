import { NativeModules } from "react-native";
import type * as Watermark from "sharedHelpers/memoryWatermark";

const mockLog = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      warnWithExtra: mockLog,
      infoWithExtra: mockLog,
    } ),
  },
} ) );

describe( "a memory jump", ( ) => {
  let footprintMB: number;
  let mapTiles: Record<string, number>;
  let watermark: typeof Watermark;

  // The next periodic sample, `seconds` from now
  const after = ( seconds: number ) => jest.advanceTimersByTimeAsync( seconds * 1000 );
  const logged = ( message: string ) => mockLog.mock.calls
    .filter( ( [name] ) => name === message )
    .map( ( [, extra] ) => extra );

  beforeEach( async ( ) => {
    jest.useFakeTimers( );
    mockLog.mockClear( );
    footprintMB = 400;
    mapTiles = { liveOverlays: 0, tileLoads: 0 };
    ( NativeModules as { ImageCropper?: unknown } ).ImageCropper = {
      memoryStats: jest.fn( async ( ) => ( { footprintMB, freeMB: 2000 } ) ),
      memorySnapshot: jest.fn( async ( ) => ( { growthMB: { malloc_small: -90 } } ) ),
      memoryCounters: jest.fn( async ( ) => ( { mapTiles: { ...mapTiles } } ) ),
    };
    jest.isolateModules( ( ) => {
      watermark = jest.requireActual<typeof Watermark>( "sharedHelpers/memoryWatermark" );
    } );
    watermark.startMemoryWatermark( );
    await after( 10 );
  } );

  afterEach( ( ) => {
    jest.useRealTimers( );
    delete ( NativeModules as { ImageCropper?: unknown } ).ImageCropper;
  } );

  it( "is followed up later, and once its map has closed", async ( ) => {
    footprintMB = 800;
    mapTiles = { liveOverlays: 2, tileLoads: 60 };
    await after( 10 );
    expect( logged( "memory_jump" ) ).toHaveLength( 1 );
    footprintMB = 700;
    await after( 20 );
    expect( logged( "memory_jump_after" ) ).toEqual( [] );
    await after( 10 );
    expect( logged( "memory_jump_after" ) ).toEqual( [expect.objectContaining( {
      beforeMB: 400,
      jumpMB: 800,
      footprintMB: 700,
      afterS: 30,
      mapClosed: false,
      snapshot: { growthMB: { malloc_small: -90 } },
    } )] );

    await after( 60 );
    expect( logged( "memory_jump_after" ) ).toHaveLength( 1 );
    mapTiles = { liveOverlays: 0, tileLoads: 60 };
    footprintMB = 450;
    await after( 10 );
    // Given a moment to let go
    expect( logged( "memory_jump_after" ) ).toHaveLength( 1 );
    await after( 100 );
    expect( logged( "memory_jump_after" ) ).toHaveLength( 2 );
    expect( logged( "memory_jump_after" )[1] ).toMatchObject( {
      footprintMB: 450, afterS: 110, mapClosed: true,
    } );
  } );

  it( "isn't followed up when no map was loading", async ( ) => {
    footprintMB = 800;
    await after( 10 );
    expect( logged( "memory_jump" ) ).toHaveLength( 1 );
    await after( 120 );
    expect( logged( "memory_jump_after" ) ).toEqual( [] );
  } );
} );
