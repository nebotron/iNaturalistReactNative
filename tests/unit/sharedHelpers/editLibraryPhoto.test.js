import { exists } from "@dr.pogodin/react-native-fs";
import { NativeModules, Platform } from "react-native";
import { unlink } from "sharedHelpers/util";

const mockExport = jest.fn( );
jest.mock( "sharedHelpers/exportLibraryOriginalForCrop", ( ) => ( {
  __esModule: true,
  default: ( ...args ) => mockExport( ...args ),
} ) );
jest.mock( "sharedHelpers/queuedDeletionAlbum", ( ) => ( {
  libraryUriFor: uri => ( uri === "ph://RESAVED"
    ? "ph://COPY"
    : uri ),
} ) );
const mockRefresh = jest.fn( );
jest.mock( "sharedHelpers/useDeviceImageThumbnail", ( ) => ( {
  refreshEditedAssetThumbnails: ( ...args ) => mockRefresh( ...args ),
} ) );
jest.mock( "sharedHelpers/util", ( ) => ( {
  unlink: jest.fn( ( ) => Promise.resolve( ) ),
} ) );

const mockEditAsset = jest.fn( );
NativeModules.ImageCropper = {
  ...NativeModules.ImageCropper,
  editAsset: ( ...args ) => mockEditAsset( ...args ),
};

const editLibraryPhoto = require( "sharedHelpers/editLibraryPhoto" ).default;

const crop = {
  x: 0.1, y: 0.1, w: 0.5, h: 0.5,
};
const edit = {
  deviceUri: "ph://ASSET",
  originalUri: "file:///photoUploads/original.jpg",
  preferLibraryOriginal: true,
  crop,
  brightness: 1.5,
};

describe( "editLibraryPhoto", ( ) => {
  const { OS } = Platform;

  beforeEach( ( ) => {
    Platform.OS = "ios";
    exists.mockResolvedValue( true );
    mockExport.mockReset( ).mockResolvedValue( "file:///cropSources/full.heic" );
    mockEditAsset.mockReset( ).mockResolvedValue( null );
    mockRefresh.mockClear( );
    unlink.mockClear( );
  } );

  afterAll( ( ) => {
    Platform.OS = OS;
  } );

  it( "edits the Photos copy from its full-resolution original", async ( ) => {
    await editLibraryPhoto( edit );
    expect( mockExport ).toHaveBeenCalledWith( "ph://ASSET", edit.originalUri );
    expect( mockEditAsset )
      .toHaveBeenCalledWith( "ph://ASSET", "file:///cropSources/full.heic", crop, 1.5 );
    expect( mockRefresh ).toHaveBeenCalledWith( "ph://ASSET" );
    expect( unlink ).toHaveBeenCalledWith( "/cropSources/full.heic" );
  } );

  it( "falls back to the copy the app kept", async ( ) => {
    mockExport.mockResolvedValue( null );
    await editLibraryPhoto( edit );
    expect( mockEditAsset ).toHaveBeenCalledWith( "ph://ASSET", edit.originalUri, crop, 1.5 );
  } );

  it( "doesn't apply a crop to an original it doesn't describe", async ( ) => {
    await editLibraryPhoto( { ...edit, preferLibraryOriginal: false } );
    expect( mockExport ).not.toHaveBeenCalled( );
    expect( mockEditAsset ).toHaveBeenCalledWith( "ph://ASSET", edit.originalUri, crop, 1.5 );
  } );

  it( "edits the asset a photo was saved back to Photos as", async ( ) => {
    await editLibraryPhoto( { ...edit, deviceUri: "ph://RESAVED" } );
    expect( mockEditAsset.mock.calls[0][0] ).toEqual( "ph://COPY" );
  } );

  it( "leaves photos that aren't in Photos alone", async ( ) => {
    await editLibraryPhoto( { ...edit, deviceUri: "file:///usbStaging/1_a.jpg" } );
    await editLibraryPhoto( { ...edit, deviceUri: undefined } );
    expect( mockEditAsset ).not.toHaveBeenCalled( );
  } );

  it( "applies only the last of several edits still waiting", async ( ) => {
    await Promise.all( [
      editLibraryPhoto( edit ),
      editLibraryPhoto( { ...edit, brightness: 2 } ),
    ] );
    expect( mockEditAsset ).toHaveBeenCalledTimes( 1 );
    expect( mockEditAsset.mock.calls[0][3] ).toEqual( 2 );
  } );

  it( "keeps the thumbnails and cleans up when the user declines", async ( ) => {
    mockEditAsset.mockRejectedValue(
      Object.assign( new Error( "no" ), { code: "EDIT_DECLINED" } ),
    );
    await expect( editLibraryPhoto( edit ) ).resolves.toBeUndefined( );
    expect( mockRefresh ).not.toHaveBeenCalled( );
    expect( unlink ).toHaveBeenCalledWith( "/cropSources/full.heic" );
  } );
} );
