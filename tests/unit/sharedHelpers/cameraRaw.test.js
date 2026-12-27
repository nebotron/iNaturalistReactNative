import { isCameraRawUri, rawExtensionOfUti } from "sharedHelpers/cameraRaw";

describe( "cameraRaw", ( ) => {
  it.each( [
    ["com.canon.cr3-raw-image", "cr3"],
    ["com.sony.arw-raw-image", "arw"],
    ["com.adobe.raw-image", "dng"],
    ["com.nikon.raw-image", "nef"],
    ["com.example.raw-image", "raw"],
    ["public.jpeg", null],
    ["public.heic", null],
    [undefined, null],
  ] )( "names a %s file %s", ( uti, extension ) => {
    expect( rawExtensionOfUti( uti ) ).toBe( extension );
  } );

  it( "recognizes raws by extension", ( ) => {
    expect( isCameraRawUri( "file:///a/3S1A6987.CR3" ) ).toBe( true );
    expect( isCameraRawUri( "/a/IMG_1.dng" ) ).toBe( true );
    expect( isCameraRawUri( "/a/IMG_1.jpg" ) ).toBe( false );
    expect( isCameraRawUri( null ) ).toBe( false );
  } );
} );
