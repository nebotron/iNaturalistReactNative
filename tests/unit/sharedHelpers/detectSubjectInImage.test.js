import { NativeModules } from "react-native";
import detectSubjectInImage, {
  detectSubjectWithConfidenceNow,
  snapCropToUploadMax,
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

  it( "logs how the detector did on CoreML when native code has a report", async ( ) => {
    const info = jest.spyOn( console, "info" ).mockImplementation( ( ) => undefined );
    const bounds = {
      x: 0.4, y: 0.3, width: 0.2, height: 0.2,
    };
    const coreMLTrial = { photos: 36, cpuMs: 390, coreMLMs: 90 };
    mockDetectSubjectBounds.mockResolvedValueOnce( { ...bounds, coreMLTrial } );
    mockDetectSubjectBounds.mockResolvedValueOnce( bounds );

    await detectSubjectInImage( "file:///tmp/photo.jpg", 2000, 1000 );
    await detectSubjectInImage( "file:///tmp/photo.jpg", 2000, 1000 );

    expect( info.mock.calls ).toEqual( [["subject_coreml_trial", coreMLTrial]] );
    info.mockRestore( );
  } );

  it( "logs how opening CoreML went, and how many photos it detected", async ( ) => {
    const info = jest.spyOn( console, "info" ).mockImplementation( ( ) => undefined );
    const bounds = {
      x: 0.4, y: 0.3, width: 0.2, height: 0.2, confidence: 0.9, detectMs: 80, viewMs: [50, 30],
    };
    const coreMLOpened = { openMs: 600, beforeMB: 500, afterMB: 560 };
    mockDetectSubjectBounds.mockResolvedValueOnce( { ...bounds, onCoreML: false, coreMLOpened } );
    mockDetectSubjectBounds.mockResolvedValue( { ...bounds, onCoreML: true } );

    for ( let i = 0; i < 100; i += 1 ) {
      // eslint-disable-next-line no-await-in-loop
      await detectSubjectInImage( "file:///tmp/photo.jpg", 2000, 1000 );
    }

    expect( info.mock.calls ).toEqual( [
      ["subject_coreml_open", coreMLOpened],
      ["subject_detection_timing", expect.objectContaining( { count: 100, onCoreML: 99 } )],
    ] );
    info.mockRestore( );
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
  describe( "snapCropToUploadMax", ( ) => {
    // A 4000x4000 photo, so a normalized side of 0.5 is 2000px
    const crop = side => ( {
      x: 0.5 - side / 2, y: 0.5 - side / 2, w: side, h: side,
    } );

    it( "frames a subject up to 10% over 2048px at 2048px about its center", ( ) => {
      const snapped = snapCropToUploadMax( crop( 2200 / 4000 ), 4000, 4000 );
      expect( snapped.w * 4000 ).toBeCloseTo( 2048 );
      expect( snapped.h * 4000 ).toBeCloseTo( 2048 );
      expect( snapped.x + snapped.w / 2 ).toBeCloseTo( 0.5 );
      expect( snapped.y + snapped.h / 2 ).toBeCloseTo( 0.5 );
    } );

    it( "keeps a subject at or under 2048px", ( ) => {
      expect( snapCropToUploadMax( crop( 0.5 ), 4000, 4000 ) ).toEqual( crop( 0.5 ) );
    } );

    it( "keeps a subject more than 10% over 2048px", ( ) => {
      const big = crop( 2300 / 4000 );
      expect( snapCropToUploadMax( big, 4000, 4000 ) ).toEqual( big );
    } );

    it( "keeps a crop taller than the photo centered on it", ( ) => {
      // 4000x2000, so a 2200px side letterboxes top and bottom
      const snapped = snapCropToUploadMax( {
        x: 0.2, y: -0.05, w: 2200 / 4000, h: 2200 / 2000,
      }, 4000, 2000 );
      expect( snapped.h * 2000 ).toBeCloseTo( 2048 );
      expect( snapped.y ).toBeCloseTo( ( 1 - 2048 / 2000 ) / 2 );
      expect( snapped.x + snapped.w / 2 ).toBeCloseTo( 0.2 + 1100 / 4000 );
    } );
  } );
} );
