import { exists } from "@dr.pogodin/react-native-fs";
import exportLibraryOriginalForCrop from "sharedHelpers/exportLibraryOriginalForCrop";
import { copyLibraryOriginal } from "sharedHelpers/findLibraryOriginal";
import imageFileSize from "sharedHelpers/imageFileSize";

jest.mock( "sharedHelpers/findLibraryOriginal", ( ) => ( {
  copyLibraryOriginal: jest.fn( ),
} ) );
jest.mock( "sharedHelpers/imageFileSize", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

const DEVICE_URI = "ph://ASSET-1/L0/001";
const FRAMED_ON_URI = "file:///photoUploads/crop-original.jpg";

const mockSizes = ( original, framedOn ) => imageFileSize.mockImplementation(
  async uri => ( uri === FRAMED_ON_URI
    ? framedOn
    : original ),
);

describe( "exportLibraryOriginalForCrop", ( ) => {
  beforeEach( ( ) => {
    copyLibraryOriginal.mockReset( ).mockImplementation( async ( _query, base ) => `${base}.heic` );
    imageFileSize.mockReset( );
    exists.mockResolvedValue( true );
  } );

  it( "exports the recorded library original", async ( ) => {
    expect( await exportLibraryOriginalForCrop( DEVICE_URI ) ).toMatch( /^file:\/\/.*\.heic$/ );
    expect( copyLibraryOriginal.mock.calls[0][0].deviceUri ).toBe( DEVICE_URI );
  } );

  it( "has nothing for a photo with no recorded original", async ( ) => {
    expect( await exportLibraryOriginalForCrop( undefined ) ).toBeNull( );
    expect( copyLibraryOriginal ).not.toHaveBeenCalled( );
  } );

  it( "has nothing when the original is gone from the library", async ( ) => {
    copyLibraryOriginal.mockResolvedValue( null );
    expect( await exportLibraryOriginalForCrop( DEVICE_URI ) ).toBeNull( );
  } );

  it( "gives up on an original that takes too long to download", async ( ) => {
    jest.useFakeTimers( );
    try {
      copyLibraryOriginal.mockReturnValue( new Promise( ( ) => {} ) );
      const result = exportLibraryOriginalForCrop( DEVICE_URI );
      await jest.advanceTimersByTimeAsync( 20_000 );
      expect( await result ).toBeNull( );
    } finally {
      jest.useRealTimers( );
    }
  } );

  it( "keeps an original framed like the file the saved crop was made on", async ( ) => {
    mockSizes( { w: 6000, h: 4000 }, { w: 2048, h: 1365 } );
    expect( await exportLibraryOriginalForCrop( DEVICE_URI, FRAMED_ON_URI ) ).not.toBeNull( );
  } );

  it( "rejects an original the saved crop doesn't fit", async ( ) => {
    mockSizes( { w: 6000, h: 4000 }, { w: 2000, h: 2000 } );
    expect( await exportLibraryOriginalForCrop( DEVICE_URI, FRAMED_ON_URI ) ).toBeNull( );
  } );
} );
