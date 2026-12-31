import { NativeModules, Platform } from "react-native";
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";

const mockFiles = new Set( );
const mockCopyAssets = jest.fn( async ( _uri, path ) => { mockFiles.add( path ); } );
const mockCopyFile = jest.fn( async ( _uri, path ) => { mockFiles.add( path ); } );
const mockDownload = jest.fn( );
jest.mock( "@dr.pogodin/react-native-fs", ( ) => ( {
  copyAssetsFileIOS: ( ...args ) => mockCopyAssets( ...args ),
  copyFile: ( ...args ) => mockCopyFile( ...args ),
  downloadFile: ( ...args ) => mockDownload( ...args ),
  exists: async path => mockFiles.has( path ),
  mkdir: async ( ) => {},
  moveFile: async ( from, to ) => {
    mockFiles.delete( from );
    mockFiles.add( to );
  },
  stat: async ( ) => ( { mtime: Date.now( ) } ),
  unlink: async path => { mockFiles.delete( path ); },
} ) );

const mockExport = jest.fn( );

describe( "ensureLocalImageForCrop with a remote photo", ( ) => {
  it( "fails rather than waiting forever on a download that broke off", async ( ) => {
    // As iOS does with one it could resume: the promise never settles
    mockDownload.mockImplementation( ( { resumable } ) => {
      setTimeout( ( ) => resumable?.( { jobId: 1 } ), 0 );
      return { jobId: 1, promise: new Promise( ( ) => {} ) };
    } );
    const url = "https://static.inaturalist.org/photos/1/large.jpg";
    await expect( ensureLocalImageForCrop( url ) ).rejects.toThrow( "Download interrupted" );

    // And the photo can be tried again
    mockDownload.mockImplementation( ( { toFile } ) => {
      mockFiles.add( toFile );
      return { jobId: 2, promise: Promise.resolve( { statusCode: 200 } ) };
    } );
    await expect( ensureLocalImageForCrop( url ) ).resolves.toMatch( /^file:.*\.jpg$/ );
  } );
} );

describe( "ensureLocalImageForCrop with an original in the image cache", ( ) => {
  const original = "https://static.inaturalist.org/photos/7/original.jpg";
  const mockCopyCached = jest.fn( );
  const originalManager = NativeModules.FasterImageViewManager;

  beforeEach( ( ) => {
    mockFiles.clear( );
    mockCopyCached.mockReset( );
    mockCopyCached.mockImplementation( async ( _url, path ) => {
      mockFiles.add( path );
      return 2000000;
    } );
    mockDownload.mockReset( );
    mockDownload.mockImplementation( ( { toFile } ) => {
      mockFiles.add( toFile );
      return { jobId: 1, promise: Promise.resolve( { statusCode: 200 } ) };
    } );
    NativeModules.FasterImageViewManager = { ...originalManager, copyCached: mockCopyCached };
  } );

  afterAll( ( ) => {
    NativeModules.FasterImageViewManager = originalManager;
  } );

  it( "copies it instead of downloading it", async ( ) => {
    const local = await ensureLocalImageForCrop(
      "https://static.inaturalist.org/photos/7/square.jpg",
      "original",
    );

    expect( mockCopyCached ).toHaveBeenCalledWith( original, expect.any( String ) );
    expect( mockDownload ).not.toHaveBeenCalled( );
    expect( [...mockFiles] ).toEqual( [local.replace( "file://", "" )] );
  } );

  it.each( [
    ["isn't cached", async ( ) => 0],
    ["can't be copied", async ( ) => { throw new Error( "COPY_FAILED" ); }],
  ] )( "downloads one that %s", async ( _case, copyCached ) => {
    mockCopyCached.mockImplementation( copyCached );

    await expect( ensureLocalImageForCrop( original, "original" ) ).resolves.toMatch( /^file:/ );
    expect( mockDownload ).toHaveBeenCalledTimes( 1 );
    expect( mockDownload.mock.calls[0][0].fromUrl ).toBe( original );
  } );

  it( "keeps a GIF's extension, which is what plays it", async ( ) => {
    await expect( ensureLocalImageForCrop(
      original.replace( /\.\w+$/, ".gif" ),
      "original",
    ) ).resolves.toMatch( /\.gif$/ );
  } );

  it( "says where the photo came from", async ( ) => {
    const noteOrigin = jest.fn( );
    await ensureLocalImageForCrop( original, "original", noteOrigin );
    await ensureLocalImageForCrop( original, "original", noteOrigin );
    mockFiles.clear( );
    mockCopyCached.mockImplementation( async ( ) => 0 );
    await ensureLocalImageForCrop( original, "original", noteOrigin );

    expect( noteOrigin.mock.calls.flat( ) ).toEqual( ["imageCache", "cropSource", "download"] );
  } );

  it( "still downloads iNaturalist's large copy", async ( ) => {
    await ensureLocalImageForCrop( original );

    expect( mockCopyCached ).not.toHaveBeenCalled( );
    expect( mockDownload.mock.calls[0][0].fromUrl ).toMatch( /large\.jpg$/ );
  } );
} );

describe( "ensureLocalImageForCrop with a Photos library asset", ( ) => {
  const originalOS = Platform.OS;

  beforeAll( ( ) => {
    Platform.OS = "ios";
  } );

  afterAll( ( ) => {
    Platform.OS = originalOS;
  } );

  beforeEach( ( ) => {
    mockFiles.clear( );
    mockCopyAssets.mockClear( );
    mockExport.mockReset( );
    NativeModules.ImageCropper = {
      ...NativeModules.ImageCropper,
      exportPHAssetCurrentVersion: ( ...args ) => mockExport( ...args ),
    };
  } );

  it.each( [
    [false, "library"],
    [true, "icloud"],
  ] )( "says where an asset came from when downloaded is %s", async ( downloaded, origin ) => {
    mockExport.mockImplementation( async ( _uri, path ) => {
      mockFiles.add( path );
      return { uri: `file://${path}`, uti: "public.jpeg", downloaded };
    } );
    const noteOrigin = jest.fn( );
    await ensureLocalImageForCrop( "ph://ASSET-ORIGIN", "original", noteOrigin );

    expect( noteOrigin ).toHaveBeenLastCalledWith( origin );
  } );

  it( "exports the photo's own HEIC bytes instead of re-encoding them", async ( ) => {
    mockExport.mockImplementation( async ( _uri, path ) => {
      mockFiles.add( path );
      return { uri: `file://${path}`, uti: "public.heic" };
    } );
    const uri = await ensureLocalImageForCrop( "ph://ASSET-1", "original" );
    expect( uri ).toMatch( /\.heic$/ );
    expect( mockCopyAssets ).not.toHaveBeenCalled( );

    // Served from the cache the second time
    const again = await ensureLocalImageForCrop( "ph://ASSET-1", "original" );
    expect( again ).toEqual( uri );
    expect( mockExport ).toHaveBeenCalledTimes( 1 );
  } );

  it( "falls back to copyAssetsFileIOS for a format it doesn't name", async ( ) => {
    mockExport.mockImplementation( async ( _uri, path ) => {
      mockFiles.add( path );
      return { uri: `file://${path}`, uti: "com.adobe.raw-image" };
    } );
    const uri = await ensureLocalImageForCrop( "ph://ASSET-2", "original" );
    expect( uri ).toMatch( /\.jpg$/ );
    expect( mockCopyAssets ).toHaveBeenCalledTimes( 1 );
    // The unused export isn't left behind
    expect( [...mockFiles].filter( path => path.endsWith( ".tmp" ) ) ).toEqual( [] );
  } );

  it( "falls back to copyAssetsFileIOS when the export fails", async ( ) => {
    mockExport.mockRejectedValue( new Error( "EXPORT_FAILED" ) );
    const uri = await ensureLocalImageForCrop( "ph://ASSET-3", "original" );
    expect( uri ).toMatch( /\.jpg$/ );
    expect( mockCopyAssets ).toHaveBeenCalledTimes( 1 );
  } );
} );

describe( "ensureLocalImageForCrop with an Android content:// photo", ( ) => {
  const originalOS = Platform.OS;
  const uri = "content://media/external/images/media/42";

  beforeAll( ( ) => {
    Platform.OS = "android";
  } );

  afterAll( ( ) => {
    Platform.OS = originalOS;
  } );

  beforeEach( ( ) => {
    mockFiles.clear( );
    mockCopyFile.mockClear( );
  } );

  it( "copies the photo's own bytes rather than re-encoding them", async ( ) => {
    const local = await ensureLocalImageForCrop( uri );

    expect( mockCopyFile ).toHaveBeenCalledWith( uri, expect.any( String ) );
    expect( local ).toMatch( /^file:\/\// );
  } );

  it( "reuses the copy it already made", async ( ) => {
    const first = await ensureLocalImageForCrop( uri );
    const second = await ensureLocalImageForCrop( uri );

    expect( second ).toBe( first );
    expect( mockCopyFile ).toHaveBeenCalledTimes( 1 );
  } );
} );
