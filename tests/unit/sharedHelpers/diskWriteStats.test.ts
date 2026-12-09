import { AppState, NativeModules } from "react-native";
import type * as Stats from "sharedHelpers/diskWriteStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

let mockRealmCommits = 0;
let mockHttpCacheChars = 0;
let mockWork: Record<string, number> = {};
jest.mock( "sharedHelpers/realmWriteStats", ( ) => ( {
  realmCommitsTotal: ( ) => mockRealmCommits,
} ) );
jest.mock( "sharedHelpers/httpCache", ( ) => ( {
  httpCacheWrittenChars: ( ) => mockHttpCacheChars,
} ) );
jest.mock( "sharedHelpers/memoryWatermark", ( ) => ( {
  memoryWorkCounts: ( ) => mockWork,
} ) );

const MINUTE = 60 * 1000;
let now = 0;
let written = { logicalMB: 0, diskMB: 0 };
const diskWrites = jest.fn( async ( ) => ( { ...written } ) );

let noteScreenDisk: typeof Stats.noteScreenDisk;
let startDiskWriteStats: typeof Stats.startDiskWriteStats;
let appStateListener: ( state: string ) => void;

const settle = async ( ) => {
  for ( let i = 0; i < 10; i += 1 ) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.resolve( );
  }
};

const lastSummary = ( ) => {
  const calls = mockInfoWithExtra.mock.calls.filter( ( [message] ) => message === "perf_disk" );
  return calls[calls.length - 1]?.[1];
};

describe( "diskWriteStats", ( ) => {
  beforeEach( ( ) => {
    now = 0;
    written = { logicalMB: 100, diskMB: 50 };
    mockRealmCommits = 0;
    mockHttpCacheChars = 0;
    mockWork = {};
    diskWrites.mockImplementation( async ( ) => ( { ...written } ) );
    jest.spyOn( Date, "now" ).mockImplementation( ( ) => now );
    jest.spyOn( global, "setInterval" ).mockImplementation( ( ) => 0 as never );
    jest.spyOn( AppState, "addEventListener" ).mockImplementation( ( _type, listener ) => {
      appStateListener = listener as typeof appStateListener;
      return { remove: jest.fn( ) } as never;
    } );
    NativeModules.ImageCropper = { ...NativeModules.ImageCropper, diskWrites };
    jest.isolateModules( ( ) => {
      ( { noteScreenDisk, startDiskWriteStats } = jest.requireActual<typeof Stats>(
        "sharedHelpers/diskWriteStats",
      ) );
    } );
    mockInfoWithExtra.mockClear( );
  } );

  afterEach( ( ) => {
    jest.restoreAllMocks( );
  } );

  it( "charges each screen what was written while it was shown", async ( ) => {
    startDiskWriteStats( "MyObservations" );
    await settle( );

    now = MINUTE;
    written = { logicalMB: 400, diskMB: 150 };
    noteScreenDisk( "ObsDetails" );
    await settle( );

    now = 11 * MINUTE;
    written = { logicalMB: 410, diskMB: 155 };
    mockRealmCommits = 7;
    mockHttpCacheChars = 2 * 1048576;
    mockWork = { cropImageStarted: 3, resizeImageStarted: 2 };
    noteScreenDisk( "Explore" );
    await settle( );

    const summary = lastSummary( );
    expect( summary.logicalMB ).toBe( 310 );
    expect( summary.diskMB ).toBe( 105 );
    expect( JSON.parse( summary.byScreen ) ).toEqual( {
      MyObservations: { logicalMB: 300, diskMB: 100, sec: 60 },
      ObsDetails: { logicalMB: 10, diskMB: 5, sec: 600 },
    } );
    expect( summary.realmCommits ).toBe( 7 );
    expect( summary.httpCacheMB ).toBe( 2 );
    expect( summary.cropImages ).toBe( 3 );
    expect( summary.resizeImages ).toBe( 2 );
  } );

  it( "charges time in the background to Background, and logs on backgrounding", async ( ) => {
    startDiskWriteStats( "Explore" );
    await settle( );

    now = MINUTE;
    written = { logicalMB: 120, diskMB: 60 };
    appStateListener( "background" );
    await settle( );
    expect( JSON.parse( lastSummary( ).byScreen ) ).toEqual( {
      Explore: { logicalMB: 20, diskMB: 10, sec: 60 },
    } );

    now = 2 * MINUTE;
    written = { logicalMB: 130, diskMB: 62 };
    appStateListener( "active" );
    await settle( );
    now = 3 * MINUTE;
    written = { logicalMB: 131, diskMB: 62 };
    appStateListener( "background" );
    await settle( );
    expect( JSON.parse( lastSummary( ).byScreen ) ).toEqual( {
      Background: { logicalMB: 10, diskMB: 2, sec: 60 },
      Explore: { logicalMB: 1, diskMB: 0, sec: 60 },
    } );
  } );

  it( "does nothing where the counters can't be read", async ( ) => {
    diskWrites.mockImplementation( async ( ) => null as never );
    startDiskWriteStats( "Explore" );
    noteScreenDisk( "ObsDetails" );
    appStateListener?.( "background" );
    await settle( );
    expect( lastSummary( ) ).toBeUndefined( );
  } );
} );
