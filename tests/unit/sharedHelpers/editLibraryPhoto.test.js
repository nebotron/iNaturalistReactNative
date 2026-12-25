import { exists } from "@dr.pogodin/react-native-fs";
import { NativeModules, Platform } from "react-native";
import { unlink } from "sharedHelpers/util";

const mockStore = new Map( );
jest.mock( "react-native-mmkv", ( ) => ( {
  MMKV: class {
    /* eslint-disable class-methods-use-this */
    getString( key ) { return mockStore.get( key ); }

    set( key, value ) { mockStore.set( key, value ); }

    delete( key ) { mockStore.delete( key ); }

    getAllKeys( ) { return [...mockStore.keys( )]; }
    /* eslint-enable class-methods-use-this */
  },
} ) );
const mockExport = jest.fn( );
jest.mock( "sharedHelpers/exportLibraryOriginalForCrop", ( ) => ( {
  __esModule: true,
  default: ( ...args ) => mockExport( ...args ),
} ) );
const mockUnsaved = new Set( );
const mockSaved = { listener: null };
jest.mock( "sharedHelpers/usbStaging", ( ) => ( {
  devicePhotoKey: uri => uri,
  isUnsavedStagedPhoto: uri => mockUnsaved.has( uri ),
} ) );
jest.mock( "sharedHelpers/queuedDeletionAlbum", ( ) => ( {
  onStagedPhotosSaved: listener => { mockSaved.listener = listener; },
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

const {
  default: editLibraryPhoto,
  retryLibraryPhotoEdits,
} = require( "sharedHelpers/editLibraryPhoto" );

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
    mockStore.clear( );
    mockUnsaved.clear( );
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

  it( "tries an edit Photos refused again later, but not forever", async ( ) => {
    mockEditAsset.mockRejectedValue( Object.assign( new Error( "x" ), { code: "EDIT_FAILED" } ) );
    await editLibraryPhoto( edit );
    await retryLibraryPhotoEdits( );
    await retryLibraryPhotoEdits( );
    await retryLibraryPhotoEdits( );
    expect( mockEditAsset ).toHaveBeenCalledTimes( 3 );
    expect( mockStore.size ).toEqual( 0 );
  } );

  it( "doesn't count a busy library as a try", async ( ) => {
    mockEditAsset.mockRejectedValue(
      Object.assign( new Error( "busy" ), { code: "PHOTOS_LIBRARY_BUSY" } ),
    );
    await editLibraryPhoto( edit );
    for ( let i = 0; i < 4; i += 1 ) {
      // eslint-disable-next-line no-await-in-loop
      await retryLibraryPhotoEdits( );
    }
    mockEditAsset.mockResolvedValue( null );
    await retryLibraryPhotoEdits( );
    expect( mockEditAsset ).toHaveBeenCalledTimes( 6 );
    expect( mockEditAsset ).toHaveBeenLastCalledWith(
      "ph://ASSET",
      "file:///cropSources/full.heic",
      crop,
      1.5,
    );
    expect( mockStore.size ).toEqual( 0 );
  } );

  it( "keeps an edit until Photos has taken it, without sending it twice", async ( ) => {
    let finish;
    mockEditAsset.mockReturnValue( new Promise( resolve => { finish = resolve; } ) );
    const editing = editLibraryPhoto( edit );
    await new Promise( resolve => { setImmediate( resolve ); } );
    expect( mockStore.size ).toEqual( 1 );
    await retryLibraryPhotoEdits( );
    expect( mockEditAsset ).toHaveBeenCalledTimes( 1 );
    finish( null );
    await editing;
    expect( mockStore.size ).toEqual( 0 );
  } );

  it( "applies an edit made while a faved USB photo was being saved to Photos", async ( ) => {
    mockUnsaved.add( "ph://USB" );
    await editLibraryPhoto( { ...edit, deviceUri: "ph://USB" } );
    expect( mockEditAsset ).not.toHaveBeenCalled( );
    mockUnsaved.clear( );
    mockSaved.listener( [{ uri: "ph://USB", crop, brightness: 1 }] );
    await new Promise( resolve => { setImmediate( resolve ); } );
    expect( mockEditAsset ).toHaveBeenCalledTimes( 1 );
    expect( mockEditAsset.mock.calls[0][3] ).toEqual( 1.5 );
  } );

  it( "leaves a USB photo saved with its edit as it is", async ( ) => {
    mockUnsaved.add( "ph://USB" );
    await editLibraryPhoto( { ...edit, deviceUri: "ph://USB" } );
    mockUnsaved.clear( );
    mockSaved.listener( [{ uri: "ph://USB", crop, brightness: 1.5 }] );
    await new Promise( resolve => { setImmediate( resolve ); } );
    expect( mockEditAsset ).not.toHaveBeenCalled( );
  } );
} );
