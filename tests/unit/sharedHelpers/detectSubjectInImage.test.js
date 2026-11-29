import { NativeModules } from "react-native";
import detectSubjectInImage, {
  detectSubjectWithConfidenceNow,
  subjectCropForFraming,
} from "sharedHelpers/detectSubjectInImage";

describe( "detectSubjectInImage", ( ) => {
  const originalImageCropper = NativeModules.ImageCropper;
  const mockDetectSubjectBounds = jest.fn( );

  beforeEach( ( ) => {
    mockDetectSubjectBounds.mockReset( );
    NativeModules.ImageCropper = {
      detectSubjectBounds: mockDetectSubjectBounds,
    };
  } );

  afterAll( ( ) => {
    NativeModules.ImageCropper = originalImageCropper;
  } );

  it( "shows the whole image when native detection finds no subject", async ( ) => {
    mockDetectSubjectBounds.mockResolvedValue( null );

    const crop = await detectSubjectInImage( "file:///tmp/photo.jpg", 2000, 1000 );
    expect( crop ).toEqual( {
      x: 0, y: 0, w: 1, h: 1,
    } );
  } );

  it( "shows the whole image when native detection throws", async ( ) => {
    mockDetectSubjectBounds.mockRejectedValue( new Error( "detector failed" ) );

    const crop = await detectSubjectInImage( "file:///tmp/photo.jpg", 2000, 1000 );
    expect( crop ).toEqual( {
      x: 0, y: 0, w: 1, h: 1,
    } );
  } );

  it( "shows the whole image when there is no native detector", async ( ) => {
    NativeModules.ImageCropper = {};

    const crop = await detectSubjectInImage( "file:///tmp/photo.jpg", 2000, 1000 );
    expect( crop ).toEqual( {
      x: 0, y: 0, w: 1, h: 1,
    } );
  } );

  it( "uses detected bounds when native detection succeeds", async ( ) => {
    mockDetectSubjectBounds.mockResolvedValue( {
      x: 0.4,
      y: 0.3,
      width: 0.2,
      height: 0.2,
    } );

    const crop = await detectSubjectInImage( "file:///tmp/photo.jpg", 2000, 1000 );

    expect( mockDetectSubjectBounds ).toHaveBeenCalledWith( "/tmp/photo.jpg" );
    expect( crop.w * 2000 ).toBeCloseTo( crop.h * 1000, 5 );
    expect( crop.x ).toBeGreaterThanOrEqual( 0 );
    expect( crop.y ).toBeGreaterThanOrEqual( 0 );
  } );

  it( "reports the detector's confidence with the crop", async ( ) => {
    mockDetectSubjectBounds.mockResolvedValue( {
      x: 0.4,
      y: 0.3,
      width: 0.2,
      height: 0.2,
      confidence: 0.3,
    } );

    const { confidence } = await detectSubjectWithConfidenceNow(
      "file:///tmp/photo.jpg",
      2000,
      1000,
    );
    expect( confidence ).toBe( 0.3 );
  } );

  it( "reports no confidence when the detector finds nothing", async ( ) => {
    mockDetectSubjectBounds.mockResolvedValue( null );

    const { confidence } = await detectSubjectWithConfidenceNow(
      "file:///tmp/photo.jpg",
      2000,
      1000,
    );
    expect( confidence ).toBe( 0 );
  } );

  describe( "subjectCropForFraming", ( ) => {
    const subject = {
      x: 0.4, y: 0.3, w: 0.2, h: 0.4,
    };

    it( "frames a confident subject", ( ) => {
      expect( subjectCropForFraming( subject, 0.9 ) ).toEqual( subject );
    } );

    it( "shows the whole image for a subject the detector is unsure of", ( ) => {
      expect( subjectCropForFraming( subject, 0.1 ) ).toEqual( {
        x: 0, y: 0, w: 1, h: 1,
      } );
    } );

    it( "keeps a crop no detector made", ( ) => {
      expect( subjectCropForFraming( subject, undefined ) ).toEqual( subject );
    } );
  } );
} );
