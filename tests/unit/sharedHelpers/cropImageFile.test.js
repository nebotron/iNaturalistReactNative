import { NativeModules } from "react-native";

const crop = {
  x: 0, y: 0, w: 0.5, h: 0.5,
};
const originalImageCropper = NativeModules.ImageCropper;
let cropImageFile;

describe( "cropImageFile", ( ) => {
  // The helper takes the native module when it's first loaded
  beforeAll( ( ) => {
    NativeModules.ImageCropper = {
      ...originalImageCropper,
      cropImage: jest.fn( async ( ...args ) => ( { path: args[5] } ) ),
    };
    cropImageFile = require( "sharedHelpers/cropImageFile" ).default;
  } );

  afterAll( ( ) => {
    NativeModules.ImageCropper = originalImageCropper;
  } );

  it( "crops a GIF to a GIF, which plays", async ( ) => {
    expect( await cropImageFile( "file:///clip.gif", crop, 100, 100 ) ).toMatch( /\.gif$/ );
  } );

  it( "crops anything else to a JPEG", async ( ) => {
    expect( await cropImageFile( "file:///photo.heic", crop, 100, 100 ) ).toMatch( /\.jpg$/ );
  } );

  // Computer vision reads a JPEG
  it( "crops a GIF to a still frame when asked", async ( ) => {
    expect( await cropImageFile(
      "file:///clip.gif",
      crop,
      100,
      100,
      undefined,
      undefined,
      undefined,
      true,
    ) ).toMatch( /\.jpg$/ );
  } );
} );
