import { exists } from "@dr.pogodin/react-native-fs";
import resolveCropEditorSource from "sharedHelpers/resolveCropEditorSource";

describe( "resolveCropEditorSource", ( ) => {
  const photo = {
    url: "https://example.com/1/square.jpg",
    localFilePath: "file:///old-container/photoUploads/cropped.jpg",
    cropOriginalLocalFilePath: "photoUploads/original.jpg",
    cropX: 0.1,
    cropY: 0.2,
    cropW: 0.3,
    cropH: 0.3,
  };
  const wholeFrame = {
    x: 0, y: 0, w: 1, h: 1,
  };
  const onDisk = ( ...names ) => exists.mockImplementation(
    async path => names.some( name => path.endsWith( name ) ),
  );

  afterEach( ( ) => exists.mockReset( ) );

  it( "opens the preserved original with its saved crop", async ( ) => {
    onDisk( "original.jpg", "cropped.jpg" );
    const source = await resolveCropEditorSource( photo );
    expect( source.uri ).toMatch( /photoUploads\/original\.jpg$/ );
    expect( source.crop ).toEqual( {
      x: 0.1, y: 0.2, w: 0.3, h: 0.3,
    } );
  } );

  it( "opens the whole cropped file when the original is gone", async ( ) => {
    onDisk( "cropped.jpg" );
    const source = await resolveCropEditorSource( photo );
    expect( source.uri ).toMatch( /photoUploads\/cropped\.jpg$/ );
    expect( source.crop ).toEqual( wholeFrame );
  } );

  // An uploaded photo's files are swept while Realm keeps their paths
  it( "opens the whole uploaded photo when no local file is left", async ( ) => {
    onDisk( );
    expect( await resolveCropEditorSource( photo ) ).toEqual( {
      uri: "https://example.com/1/original.jpg",
      crop: wholeFrame,
    } );
  } );

  it( "has no crop for an uploaded photo that was never cropped", async ( ) => {
    onDisk( );
    expect( await resolveCropEditorSource( { url: photo.url } ) ).toEqual( {
      uri: "https://example.com/1/original.jpg",
      crop: null,
    } );
  } );
} );
