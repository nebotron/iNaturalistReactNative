import { Image, NativeModules } from "react-native";
import { getAnimalCrop, saveAnimalCrop } from "sharedHelpers/animalCropLog";
import {
  confirmLabel,
  detectForCropLog,
  getCropLogDetection,
  isCropLogChecked,
  isLabelConfirmed,
  labelSuspicion,
} from "sharedHelpers/cropLogReview";
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";

jest.mock( "sharedHelpers/ensureLocalImageForCrop", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

const mockEnsureLocal = ensureLocalImageForCrop as jest.Mock;
const mockDetectBounds = jest.fn( );
const originalImageCropper = NativeModules.ImageCropper;

const photoUrl = ( id: number ) => (
  `https://inaturalist-open-data.s3.amazonaws.com/photos/${id}/large.jpg`
);
const LABEL = {
  x: 0.1, y: 0.1, w: 0.2, h: 0.2,
};
const respondWith = ( statusForHost: ( url: string ) => number ) => {
  global.fetch = jest.fn( url => Promise.resolve( {
    ok: true, status: statusForHost( String( url ) ),
  } ) ) as unknown as typeof fetch;
};

beforeEach( ( ) => {
  jest.clearAllMocks( );
  NativeModules.ImageCropper = { detectSubjectBounds: mockDetectBounds };
  mockEnsureLocal.mockResolvedValue( "file:///tmp/photo.jpg" );
  mockDetectBounds.mockResolvedValue( {
    x: 0.5, y: 0.5, width: 0.25, height: 0.25, confidence: 0.8,
  } );
  respondWith( ( ) => 200 );
  jest.spyOn( Image, "getSize" ).mockImplementation( ( _uri, onSuccess ) => {
    onSuccess?.( 1000, 1000 );
    return Promise.resolve( { width: 1000, height: 1000 } );
  } );
} );

afterAll( ( ) => {
  NativeModules.ImageCropper = originalImageCropper;
} );

describe( "labelSuspicion", ( ) => {
  const detection = {
    crop: LABEL, confidence: 0.8, width: 1000, height: 1000,
  };

  it( "is nothing for a label that frames the detected subject", ( ) => {
    expect( labelSuspicion( LABEL, detection ) ).toBeCloseTo( 0 );
  } );

  it( "is the detector's confidence for a label somewhere else", ( ) => {
    expect( labelSuspicion( { ...LABEL, x: 0.7 }, detection ) ).toBeCloseTo( 0.8 );
  } );

  it( "compares only the part of a detected square inside the photo", ( ) => {
    const whole = {
      x: 0, y: 0, w: 1, h: 1,
    };
    const letterboxed = {
      x: 0, y: -0.25, w: 1, h: 1.5,
    };
    expect( labelSuspicion( whole, { ...detection, crop: letterboxed } ) ).toBeCloseTo( 0 );
  } );
} );

describe( "detectForCropLog", ( ) => {
  it( "scores a photo only once", async ( ) => {
    const url = photoUrl( 1 );
    await Promise.all( [detectForCropLog( url ), detectForCropLog( url )] );
    await detectForCropLog( url );

    expect( mockDetectBounds ).toHaveBeenCalledTimes( 1 );
    expect( getCropLogDetection( url ) ).toMatchObject( { confidence: 0.8, width: 1000 } );
  } );

  it( "leaves the detector free while photos download", async ( ) => {
    mockEnsureLocal.mockImplementation( url => ( url === photoUrl( 12 )
      ? Promise.resolve( "file:///tmp/photo.jpg" )
      : new Promise( ( ) => {} ) ) );
    void detectForCropLog( photoUrl( 10 ), { inAdvance: true } );
    void detectForCropLog( photoUrl( 11 ), { inAdvance: true } );

    await expect( detectForCropLog( photoUrl( 12 ), { inAdvance: true } ) )
      .resolves.toMatchObject( { confidence: 0.8 } );
  } );

  it( "drops an entry whose photo is on neither iNaturalist host", async ( ) => {
    const url = photoUrl( 2 );
    saveAnimalCrop( url, LABEL );
    mockEnsureLocal.mockRejectedValue( new Error( "Download failed with status 403" ) );
    respondWith( requested => ( requested.includes( "amazonaws" )
      ? 403
      : 404 ) );

    await detectForCropLog( url );

    expect( getAnimalCrop( url ) ).toBeNull( );
  } );

  it( "keeps an entry whose photo moved to the other host", async ( ) => {
    const url = photoUrl( 3 );
    saveAnimalCrop( url, LABEL );
    mockEnsureLocal.mockRejectedValue( new Error( "Download failed with status 403" ) );
    respondWith( requested => ( requested.includes( "amazonaws" )
      ? 403
      : 200 ) );

    await detectForCropLog( url );

    expect( getAnimalCrop( url ) ).toMatchObject( LABEL );
  } );

  it( "keeps an entry it can't check offline, to be tried again", async ( ) => {
    const url = photoUrl( 4 );
    saveAnimalCrop( url, LABEL );
    mockEnsureLocal.mockRejectedValue( new Error( "offline" ) );
    global.fetch = jest.fn( ( ) => Promise.reject( new Error( "offline" ) ) );

    await detectForCropLog( url );

    expect( getAnimalCrop( url ) ).toMatchObject( LABEL );
    expect( isCropLogChecked( url ) ).toBe( false );
  } );
} );

describe( "confirmLabel", ( ) => {
  it( "holds only for the label that was confirmed, and keeps the detection", async ( ) => {
    const url = photoUrl( 5 );
    await detectForCropLog( url );
    confirmLabel( url, LABEL );

    expect( isLabelConfirmed( url, LABEL ) ).toBe( true );
    expect( isLabelConfirmed( url, { ...LABEL, x: 0.4 } ) ).toBe( false );
    expect( getCropLogDetection( url ) ).not.toBeNull( );
  } );
} );
