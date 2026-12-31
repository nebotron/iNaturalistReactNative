import { NativeModules } from "react-native";
import type * as Stats from "sharedHelpers/networkStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

let mockFiles = { downloads: 0, bytes: 0 };
jest.mock( "sharedHelpers/downloadToFile", ( ) => ( {
  fileDownloadsTotal: ( ) => mockFiles,
} ) );

const networkTotals = jest.fn( );
let logNetworkStats: typeof Stats.logNetworkStats;

const photos = ( requests: number, receivedKB: number, cached = 0 ) => ( {
  requests, cached, receivedKB, sentKB: 0,
} );

describe( "networkStats", ( ) => {
  beforeEach( ( ) => {
    mockInfoWithExtra.mockClear( );
    mockFiles = { downloads: 0, bytes: 0 };
    networkTotals.mockReset( );
    NativeModules.ImageCropper = { ...NativeModules.ImageCropper, networkTotals };
    jest.isolateModules( ( ) => {
      ( { logNetworkStats } = jest.requireActual<typeof Stats>( "sharedHelpers/networkStats" ) );
    } );
  } );

  it( "logs what was transferred since the last line, biggest first", async ( ) => {
    networkTotals.mockResolvedValueOnce( {
      kinds: { "images photos large": photos( 10, 10240 ) },
      prefetch: { downloaded: 8, shown: 2 },
    } );
    await logNetworkStats( );

    networkTotals.mockResolvedValueOnce( {
      kinds: {
        "reactNative api observations": {
          requests: 2, cached: 0, receivedKB: 1024, sentKB: 512,
        },
        "images photos large": photos( 14, 15360, 3 ),
      },
      prefetch: { downloaded: 12, shown: 3, byCaller: { identify: { downloaded: 12, shown: 3 } } },
    } );
    mockFiles = { downloads: 1, bytes: 2 * 1024 * 1024 };
    await logNetworkStats( );

    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 2 );
    const [message, extra] = mockInfoWithExtra.mock.calls[1];
    expect( message ).toBe( "perf_net" );
    expect( extra ).toMatchObject( {
      requests: 7, receivedMB: 8, sentMB: 0.5, fileDownloads: 1, fileDownloadsMB: 2,
    } );
    expect( Object.entries( JSON.parse( extra.byKind ) ) ).toEqual( [
      ["images photos large", {
        requests: 4, cached: 3, receivedMB: 5, sentMB: 0,
      }],
      ["reactNative api observations", {
        requests: 2, cached: 0, receivedMB: 1, sentMB: 0.5,
      }],
    ] );
    expect( JSON.parse( extra.prefetchSinceLaunch ) ).toEqual( {
      downloaded: 12, shown: 3, byCaller: { identify: { downloaded: 12, shown: 3 } },
    } );
  } );

  it( "logs nothing when nothing was requested", async ( ) => {
    networkTotals.mockResolvedValue( { kinds: { "images photos large": photos( 1, 100 ) } } );
    await logNetworkStats( );
    await logNetworkStats( );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
  } );

  it( "logs nothing where the counts can't be read", async ( ) => {
    networkTotals.mockRejectedValue( new Error( "no counts" ) );
    await logNetworkStats( );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );
  } );
} );
