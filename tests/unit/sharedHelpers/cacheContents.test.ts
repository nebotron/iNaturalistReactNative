import useAudioIdHistory, { NO_SPECIES } from "components/AudioId/audioIdHistory";
import { NativeModules } from "react-native";
import getCacheContents from "sharedHelpers/cacheContents";

const MB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
let mockDirs: Record<string, { name: string; size: number; mtime?: Date }[]> = {};

jest.mock( "@dr.pogodin/react-native-fs", ( ) => ( {
  CachesDirectoryPath: "/caches",
  DocumentDirectoryPath: "/docs",
  TemporaryDirectoryPath: "/tmp",
  readDir: async ( path: string ) => {
    const files = mockDirs[path.split( "/" ).pop( ) ?? ""];
    if ( !files ) throw new Error( "no such folder" );
    return files.map( file => ( { ...file, isFile: ( ) => true } ) );
  },
} ) );

describe( "getCacheContents", ( ) => {
  beforeEach( ( ) => { mockDirs = {}; } );

  it( "sizes the image cache by when each image was last shown", async ( ) => {
    const shown = ( days: number ) => new Date( Date.now( ) - days * DAY_MS );
    mockDirs["com.github.kean.Nuke.DataCache"] = [
      { name: "a", size: 2 * MB, mtime: shown( 0 ) },
      { name: "b", size: 3 * MB, mtime: shown( 40 ) },
      { name: "c", size: 4 * MB, mtime: shown( 50 ) },
      { name: "d.caf", size: 6 * MB, mtime: shown( 2 ) },
    ];
    const { imageCacheByAge } = await getCacheContents( );
    expect( JSON.parse( imageCacheByAge ) ).toEqual( {
      under1d: { n: 1, mb: 2 },
      older: { n: 2, mb: 7 },
      sounds: { n: 1, mb: 6 },
    } );
  } );

  it( "reports how long the images read from the cache had gone unread", async ( ) => {
    NativeModules.FasterImageViewManager = {
      cacheReadsByAge: async ( ) => ( { under1d: [40, 5 * 1024], under14d: [2, 1024] } ),
    };
    const { imageCacheReads } = await getCacheContents( );
    delete NativeModules.FasterImageViewManager;
    expect( JSON.parse( imageCacheReads ) ).toEqual( {
      under1d: { n: 40, mb: 5 },
      under14d: { n: 2, mb: 1 },
    } );
  } );

  it( "sizes Audio ID clips by why they're kept", async ( ) => {
    const { addClip } = useAudioIdHistory.getState( );
    const detected = addClip( NO_SPECIES, 1 );
    const handSaved = addClip( NO_SPECIES, 1, { manual: true } );
    mockDirs.audioIdClips = [
      { name: `${detected.id}.m4a`, size: MB },
      { name: `${detected.id}-15s.m4a`, size: 3 * MB },
      { name: `${handSaved.id}-15s.m4a`, size: 3 * MB },
      { name: "gone-15s.m4a", size: 5 * MB },
    ];
    const { audioClipsByKind } = await getCacheContents( );
    expect( JSON.parse( audioClipsByKind ) ).toEqual( {
      detected: { n: 2, mb: 4 },
      handSaved: { n: 1, mb: 3 },
      leftover: { n: 1, mb: 5 },
    } );
  } );

  it( "reports nothing for folders that aren't there", async ( ) => {
    expect( await getCacheContents( ) ).toEqual( {
      imageCacheByAge: "{}",
      imageCacheReads: "{}",
      audioClipsByKind: "{}",
      largestMmkvFilesKB: "{}",
    } );
  } );
} );
