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

let mockWriters: Record<string, number> = {};
jest.mock( "sharedHelpers/diskWriters", ( ) => ( {
  countMmkvWrites: jest.fn( ),
  diskWriterTotals: ( ) => ( { ...mockWriters } ),
} ) );
const mockStat = jest.fn( );
jest.mock( "@dr.pogodin/react-native-fs", ( ) => ( {
  stat: ( path: string ) => mockStat( path ),
} ) );

const MB = 1048576;
const MINUTE = 60 * 1000;
let now = 0;
let written: {
  logicalMB: number; diskMB: number; writers?: Record<string, number>; gpuSec?: number;
} = {
  logicalMB: 0, diskMB: 0,
};
const diskWrites = jest.fn( async ( ) => ( { ...written } ) );
const changedFolders = jest.fn( );

let noteScreenDisk: typeof Stats.noteScreenDisk;
let startDiskWriteStats: typeof Stats.startDiskWriteStats;
let appStateListener: ( state: string ) => void;

// By a screen where nothing counted wrote
const NONE = { commits: 0, by: {} };

const settle = async ( ) => {
  for ( let i = 0; i < 20; i += 1 ) {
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
    mockWriters = {};
    mockStat.mockResolvedValue( { size: 50 * MB } );
    diskWrites.mockImplementation( async ( ) => ( { ...written } ) );
    jest.spyOn( Date, "now" ).mockImplementation( ( ) => now );
    jest.spyOn( global, "setInterval" ).mockImplementation( ( ) => 0 as never );
    jest.spyOn( AppState, "addEventListener" ).mockImplementation( ( _type, listener ) => {
      appStateListener = listener as typeof appStateListener;
      return { remove: jest.fn( ) } as never;
    } );
    NativeModules.ImageCropper = { ...NativeModules.ImageCropper, diskWrites };
    changedFolders.mockReset( ).mockResolvedValue( { folders: {}, cut: false } );
    NativeModules.StorageFiles = { ...NativeModules.StorageFiles, changedFolders };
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

  it( "names the folders written to since the last line", async ( ) => {
    now = 5;
    startDiskWriteStats( "Explore" );
    await settle( );
    changedFolders.mockResolvedValue( {
      folders: {
        "Library/Caches/maps": { files: 3, newBytes: 2 * MB, changedBytes: 0 },
        "Library/Application Support/db": { files: 1, newBytes: 0, changedBytes: 40 * MB },
      },
      cut: true,
    } );
    now = 11 * MINUTE;
    written = { logicalMB: 200, diskMB: 150 };
    noteScreenDisk( "ObsDetails" );
    await settle( );

    expect( JSON.parse( lastSummary( ).changedFolders ) ).toEqual( {
      "Library/Application Support/db": { files: 1, new: 0, changed: 40 },
      "Library/Caches/maps": { files: 3, new: 2, changed: 0 },
    } );
    expect( lastSummary( ).changedFoldersCut ).toBe( true );

    now = 22 * MINUTE;
    written = { logicalMB: 300, diskMB: 250 };
    noteScreenDisk( "Explore" );
    await settle( );
    expect( changedFolders ).toHaveBeenLastCalledWith( 11 * MINUTE );
  } );

  it( "still reports when the folders can't be read", async ( ) => {
    changedFolders.mockRejectedValue( new Error( "no" ) );
    startDiskWriteStats( "Explore" );
    await settle( );
    now = 11 * MINUTE;
    written = { logicalMB: 200, diskMB: 150 };
    noteScreenDisk( "ObsDetails" );
    await settle( );
    expect( lastSummary( ).logicalMB ).toBe( 100 );
    expect( lastSummary( ).changedFolders ).toBeUndefined( );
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
      MyObservations: {
        logicalMB: 300, diskMB: 100, sec: 60, ...NONE,
      },
      ObsDetails: {
        logicalMB: 10, diskMB: 5, sec: 600, commits: 7, by: {},
      },
    } );
    expect( summary.realmCommits ).toBe( 7 );
    expect( summary.httpCacheMB ).toBe( 2 );
    expect( summary.cropImages ).toBe( 3 );
    expect( summary.resizeImages ).toBe( 2 );
  } );

  it( "charges each screen the GPU time taken while it was shown", async ( ) => {
    written = { logicalMB: 100, diskMB: 50, gpuSec: 12 };
    startDiskWriteStats( "CameraPairs" );
    await settle( );
    now = MINUTE;
    written = { logicalMB: 102, diskMB: 51, gpuSec: 57.25 };
    noteScreenDisk( "ObsDetails" );
    await settle( );
    now = 2 * MINUTE;
    written = { logicalMB: 104, diskMB: 52, gpuSec: 57.25 };
    appStateListener( "background" );
    await settle( );
    const byScreen = JSON.parse( lastSummary( ).byScreen );
    expect( byScreen.CameraPairs ).toMatchObject( { sec: 60, gpuSec: 45.3 } );
    expect( byScreen.ObsDetails ).toMatchObject( { sec: 60, gpuSec: 0 } );
  } );

  it( "charges time in the background to Background, and logs on backgrounding", async ( ) => {
    startDiskWriteStats( "Explore" );
    await settle( );

    now = MINUTE;
    written = { logicalMB: 120, diskMB: 60 };
    appStateListener( "background" );
    await settle( );
    expect( JSON.parse( lastSummary( ).byScreen ) ).toEqual( {
      Explore: {
        logicalMB: 20, diskMB: 10, sec: 60, ...NONE,
      },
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
      Background: {
        logicalMB: 10, diskMB: 2, sec: 60, ...NONE,
      },
      Explore: {
        logicalMB: 1, diskMB: 0, sec: 60, ...NONE,
      },
    } );
  } );

  it( "counts a window that wrote next to nothing in the next line", async ( ) => {
    startDiskWriteStats( "Explore" );
    await settle( );

    now = MINUTE;
    written = { logicalMB: 100.4, diskMB: 50 };
    appStateListener( "background" );
    await settle( );
    expect( lastSummary( ) ).toBeUndefined( );

    now = 2 * MINUTE;
    written = { logicalMB: 101.2, diskMB: 50 };
    appStateListener( "active" );
    await settle( );
    appStateListener( "background" );
    await settle( );
    const summary = lastSummary( );
    expect( summary.logicalMB ).toBe( 1.2 );
    expect( summary.windowSec ).toBe( 120 );
  } );

  it( "names what wrote while each screen was shown", async ( ) => {
    written = { logicalMB: 100, diskMB: 50, writers: { crop: 5 * MB } };
    mockWriters = { resize: 10 * MB };
    startDiskWriteStats( "Suggestions", "/db.realm" );
    await settle( );

    now = MINUTE;
    mockRealmCommits = 4;
    written = { logicalMB: 130, diskMB: 90, writers: { crop: 7 * MB, imageCache: 3 * MB } };
    mockWriters = { resize: 10 * MB, "mmkv:cv-suggestions-cache": 20 * MB };
    noteScreenDisk( "ObsEdit" );
    await settle( );

    now = 2 * MINUTE;
    mockWriters = { resize: 11 * MB, "mmkv:cv-suggestions-cache": 20 * MB };
    mockStat.mockResolvedValue( { size: 58 * MB } );
    appStateListener( "background" );
    await settle( );

    const summary = lastSummary( );
    const byScreen = JSON.parse( summary.byScreen );
    expect( byScreen.Suggestions ).toMatchObject( {
      commits: 4, by: { "mmkv:cv-suggestions-cache": 20, imageCache: 3, crop: 2 },
    } );
    expect( byScreen.Suggestions.by ).not.toHaveProperty( "resize" );
    expect( byScreen.ObsEdit ).toMatchObject( { commits: 0, by: { resize: 1 } } );
    expect( summary.realmMB ).toBe( 58 );
    expect( summary.realmGrowthMB ).toBe( 8 );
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
