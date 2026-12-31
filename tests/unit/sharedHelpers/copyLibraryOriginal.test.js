import { NativeModules } from "react-native";

const exportPHAsset = jest.fn( );

// The native module is read when findLibraryOriginal loads
const loadCopyLibraryOriginal = ( ) => {
  let copyLibraryOriginal;
  NativeModules.ImageCropper = { ...NativeModules.ImageCropper, exportPHAsset };
  jest.isolateModules( ( ) => {
    jest.doMock( "react-native", ( ) => ( { NativeModules, Platform: { OS: "ios" } } ) );
    // eslint-disable-next-line global-require
    ( { copyLibraryOriginal } = require( "sharedHelpers/findLibraryOriginal" ) );
  } );
  return copyLibraryOriginal;
};

jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: { extend: ( ) => ( { info: jest.fn( ), error: jest.fn( ) } ) },
} ) );
jest.mock( "sharedHelpers/photoCameraInfo", ( ) => ( { readCameraInfo: jest.fn( ) } ) );
jest.mock( "sharedHelpers/usbStaging", ( ) => ( { readableUriForDevicePhoto: jest.fn( ) } ) );

describe( "copyLibraryOriginal", ( ) => {
  it.each( [
    ["com.canon.cr3-raw-image", "/tmp/a.cr3"],
    ["com.adobe.raw-image", "/tmp/a.dng"],
    ["public.heic", "/tmp/a.heic"],
    ["public.jpeg", "/tmp/a.jpg"],
  ] )( "names the copy of a %s original %s", async ( uti, path ) => {
    exportPHAsset.mockResolvedValue( { uti } );
    const copyLibraryOriginal = loadCopyLibraryOriginal( );
    expect( await copyLibraryOriginal( { uuid: "a", deviceUri: "ph://ASSET-1" }, "/tmp/a" ) )
      .toBe( path );
  } );

  it( "says whether the original was on the phone, in iCloud or not to be had", async ( ) => {
    const copyLibraryOriginal = loadCopyLibraryOriginal( );
    const noteOrigin = jest.fn( );
    const query = { uuid: "a", deviceUri: "ph://ASSET-1" };
    exportPHAsset.mockResolvedValueOnce( { uti: "public.jpeg", downloaded: false } );
    await copyLibraryOriginal( query, "/tmp/a", noteOrigin );
    exportPHAsset.mockResolvedValueOnce( { uti: "public.jpeg", downloaded: true } );
    await copyLibraryOriginal( query, "/tmp/a", noteOrigin );
    exportPHAsset.mockRejectedValueOnce( new Error( "PHAsset not found" ) );
    await copyLibraryOriginal( query, "/tmp/a", noteOrigin );

    expect( noteOrigin.mock.calls.flat( ) ).toEqual( ["library", "icloud", "libraryFailed"] );
  } );
} );
