import { NativeModules } from "react-native";
import logSharedPhoto from "sharedHelpers/logSharedPhoto";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args ) => mockInfoWithExtra( ...args ),
      error: jest.fn( ),
    } ),
  },
} ) );

const steps = { developed: false, converted: true, cropped: false };

describe( "logSharedPhoto", ( ) => {
  beforeEach( ( ) => {
    mockInfoWithExtra.mockClear( );
    NativeModules.ImageCropper = {
      ...NativeModules.ImageCropper,
      photoAssetFormats: jest.fn( async ( ) => "1:public.heic" ),
      imageColorInfo: jest.fn( async path => ( { type: path } ) ),
    };
  } );

  it( "logs the library format and both files, without the photo's id", async ( ) => {
    await logSharedPhoto( {
      ...steps, libraryUri: "ph://ASSET-1", sourcePath: "a", sentPath: "b",
    } );
    expect( mockInfoWithExtra ).toHaveBeenCalledWith( "share_photo", {
      ...steps, library: "1:public.heic", source: "{\"type\":\"a\"}", sent: "{\"type\":\"b\"}",
    } );
  } );

  it( "says when the uploaded copy was shared, and survives an unreadable file", async ( ) => {
    NativeModules.ImageCropper.imageColorInfo.mockRejectedValue( new Error( "no source" ) );
    await logSharedPhoto( { ...steps, sourcePath: "a", sentPath: "b" } );
    expect( mockInfoWithExtra.mock.calls[0][1] ).toMatchObject( {
      library: "none, shared the uploaded copy", sent: "Error: no source",
    } );
  } );
} );
