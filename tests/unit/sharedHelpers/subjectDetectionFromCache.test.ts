import { Image, NativeModules } from "react-native";
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";
import { resolveSubjectDetectionForUri } from "sharedHelpers/useSubjectDetectionForUri";

jest.mock( "sharedHelpers/ensureLocalImageForCrop", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => Promise.resolve( "file:///tmp/large.jpg" ) ),
} ) );

const BOUNDS = {
  x: 0.4, y: 0.3, width: 0.1, height: 0.2, confidence: 0.8,
};
// The square around BOUNDS in a 1024x512 photo
const CROP = {
  x: expect.closeTo( 0.4 ),
  y: expect.closeTo( 0.3 ),
  w: expect.closeTo( 0.1 ),
  h: expect.closeTo( 0.2 ),
};

const mockDetectInPhoto = jest.fn( );
const mockDetectInFile = jest.fn( );
const originalImageCropper = NativeModules.ImageCropper;

beforeEach( ( ) => {
  jest.clearAllMocks( );
  mockDetectInPhoto.mockResolvedValue( {
    imageWidth: 1024, imageHeight: 512, bounds: BOUNDS,
  } );
  mockDetectInFile.mockResolvedValue( BOUNDS );
  NativeModules.ImageCropper = {
    ...originalImageCropper,
    detectSubjectInPhoto: mockDetectInPhoto,
    detectSubjectBounds: mockDetectInFile,
  };
  jest.spyOn( Image, "getSize" ).mockImplementation( ( _uri, onSuccess ) => {
    onSuccess?.( 1024, 512 );
    return undefined as never;
  } );
} );

afterAll( ( ) => {
  NativeModules.ImageCropper = originalImageCropper;
} );

describe( "subject detection on a web photo", ( ) => {
  it( "reads an original from the image cache, downloading nothing else", async ( ) => {
    const uri = "https://static.inaturalist.org/photos/1/original.jpeg";

    expect( await resolveSubjectDetectionForUri( uri ) ).toEqual( {
      crop: CROP, confidence: 0.8, imageWidth: 1024, imageHeight: 512,
    } );
    expect( mockDetectInPhoto ).toHaveBeenCalledWith( uri );
    expect( ensureLocalImageForCrop ).not.toHaveBeenCalled( );

    // And is remembered
    await resolveSubjectDetectionForUri( uri );
    expect( mockDetectInPhoto ).toHaveBeenCalledTimes( 1 );
  } );

  it( "keeps the whole photo when the original has no subject", async ( ) => {
    mockDetectInPhoto.mockResolvedValue( { imageWidth: 1024, imageHeight: 512, bounds: null } );

    expect( await resolveSubjectDetectionForUri(
      "https://static.inaturalist.org/photos/2/original.jpg",
    ) ).toMatchObject( {
      crop: {
        x: 0, y: 0, w: 1, h: 1,
      },
      confidence: 0,
    } );
    expect( ensureLocalImageForCrop ).not.toHaveBeenCalled( );
  } );

  it( "doesn't fetch the original of a photo shown smaller", async ( ) => {
    const uri = "https://static.inaturalist.org/photos/3/medium.jpg";

    expect( await resolveSubjectDetectionForUri( uri ) ).toMatchObject( { crop: CROP } );
    expect( mockDetectInPhoto ).not.toHaveBeenCalled( );
    expect( ensureLocalImageForCrop ).toHaveBeenCalledWith( uri );
  } );

  it( "downloads a copy when the original can't be read", async ( ) => {
    mockDetectInPhoto.mockRejectedValue( new Error( "LOAD_FAILED" ) );
    const uri = "https://static.inaturalist.org/photos/4/original.jpg";

    expect( await resolveSubjectDetectionForUri( uri ) ).toMatchObject( {
      crop: CROP, confidence: 0.8,
    } );
    expect( ensureLocalImageForCrop ).toHaveBeenCalledWith( uri );
  } );

  it( "downloads a copy where the app can't read the image cache", async ( ) => {
    delete NativeModules.ImageCropper.detectSubjectInPhoto;
    const uri = "https://static.inaturalist.org/photos/5/original.jpg";

    expect( await resolveSubjectDetectionForUri( uri ) ).toMatchObject( { crop: CROP } );
    expect( ensureLocalImageForCrop ).toHaveBeenCalledWith( uri );
  } );
} );
