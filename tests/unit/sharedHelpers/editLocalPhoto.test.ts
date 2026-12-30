import { photoUploadPath } from "appConstants/paths";
import { NativeModules } from "react-native";
import { Images } from "react-native-nitro-image";
import cropImageFile from "sharedHelpers/cropImageFile";
import editLocalPhoto from "sharedHelpers/editLocalPhoto";

jest.mock( "sharedHelpers/cropImageFile", ( ) => jest.fn( ) );

describe( "editLocalPhoto", ( ) => {
  it( "crops the rotated image and saves it as a new file in photoUploads", async ( ) => {
    const cropped = { saveToFileAsync: jest.fn( ) };
    const rotated = { cropAsync: jest.fn( async ( ) => cropped ) };
    const original = { rotateAsync: jest.fn( async ( ) => rotated ) };
    // A partial stand-in for nitro-image's Image, with only the methods this edit calls
    jest.mocked( Images.loadFromFileAsync ).mockResolvedValueOnce( original as never );
    const sourcePath = `${photoUploadPath}/original.jpg`;

    const editedPath = await editLocalPhoto( sourcePath, {
      rotation: 90,
      cropRectangle: {
        startX: 10, startY: 20, endX: 30, endY: 40,
      },
    } );

    expect( Images.loadFromFileAsync ).toHaveBeenCalledWith( sourcePath );
    expect( original.rotateAsync ).toHaveBeenCalledWith( 90, false );
    expect( rotated.cropAsync ).toHaveBeenCalledWith( 10, 20, 30, 40 );
    expect( cropped.saveToFileAsync ).toHaveBeenCalledWith( editedPath, "jpg", 100 );
    expect( editedPath ).toMatch( new RegExp( `^${photoUploadPath}/.+\\.jpg$` ) );
    expect( editedPath ).not.toEqual( sourcePath );
  } );

  it( "crops every frame of a GIF", async ( ) => {
    jest.mocked( Images.loadFromFileAsync ).mockClear( );
    const original = NativeModules.ImageCropper;
    jest.mocked( cropImageFile ).mockResolvedValueOnce( `file://${photoUploadPath}/cropped.gif` );
    NativeModules.ImageCropper = {
      ...original,
      cropImage: jest.fn( ),
      imageSize: jest.fn( async ( ) => ( { width: 100, height: 80 } ) ),
    };

    const editedPath = await editLocalPhoto( `${photoUploadPath}/original.gif`, {
      rotation: 0,
      cropRectangle: {
        startX: 10, startY: 20, endX: 30, endY: 40,
      },
    } );
    NativeModules.ImageCropper = original;

    expect( cropImageFile ).toHaveBeenCalledWith( `file://${photoUploadPath}/original.gif`, {
      x: 0.1, y: 0.25, w: 0.2, h: 0.25,
    }, 100, 80 );
    expect( editedPath ).toBe( `${photoUploadPath}/cropped.gif` );
    expect( Images.loadFromFileAsync ).not.toHaveBeenCalled( );
  } );
} );
