import { readFile, unlink } from "@dr.pogodin/react-native-fs";
import NetInfo from "@react-native-community/netinfo";
import { isCurrentUser } from "components/LoginSignUp/AuthenticationService";
import { NativeModules } from "react-native";
import Config from "react-native-config";
import {
  SAMPLE_LIMITS, saveImportCrop, sendImportCrops,
} from "sharedHelpers/importCropSamples";

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  isCurrentUser: jest.fn( async ( ) => true ),
} ) );

const START = {
  x: 0.2, y: 0.2, w: 0.4, h: 0.4,
};
const CORRECTED = { ...START, x: 0.4 };

const mockFetch = jest.fn( );
const saveDetectionCopy = jest.fn( );
const puts = ( path: string ) => mockFetch.mock.calls
  .filter( ( [url] ) => url.startsWith( `https://fb.test/${path}/` ) )
  .map( ( [, { body }] ) => JSON.parse( body ) );

let photo = 0;
const crop = async ( changes = {} ) => {
  photo += 1;
  await saveImportCrop( {
    photoKey: `ph://${photo}`,
    sourceUri: "file:///original.jpg",
    size: { w: 4000, h: 3000 },
    crop: CORRECTED,
    startCrop: START,
    detection: { crop: START, confidence: 0.8 },
    uploadSized: false,
    session: "session",
    takenAt: 1_790_000_000,
    ...changes,
  } );
  await sendImportCrops( );
};

beforeAll( ( ) => {
  ( Config as Record<string, string> ).CROP_LOG_FIREBASE_URL = "https://fb.test";
  global.fetch = mockFetch;
  NativeModules.ImageCropper = { ...NativeModules.ImageCropper, saveDetectionCopy };
} );

beforeEach( ( ) => {
  jest.clearAllMocks( );
  mockFetch.mockResolvedValue( { ok: true } );
  saveDetectionCopy.mockResolvedValue( null );
  ( readFile as jest.Mock ).mockResolvedValue( "image" );
  ( unlink as jest.Mock ).mockResolvedValue( undefined );
  ( NetInfo.fetch as jest.Mock ).mockResolvedValue( { type: "wifi" } );
  ( isCurrentUser as jest.Mock ).mockResolvedValue( true );
} );

describe( "importCropSamples", ( ) => {
  it( "sends the photo, then its label, without the photo's uri", async ( ) => {
    await crop( );

    expect( mockFetch.mock.calls.map( ( [url] ) => url.split( "/" )[3] ) )
      .toEqual( ["import_crop_images", "import_crops"] );
    expect( puts( "import_crops" )[0] ).toMatchObject( {
      kind: "corrected", crop: CORRECTED, startCrop: START, session: "session",
    } );
    expect( JSON.stringify( puts( "import_crops" ) ) ).not.toMatch( /ph:|file:/ );
    expect( unlink ).toHaveBeenCalledTimes( 1 );
  } );

  it( "tells accepted framings from corrected ones", async ( ) => {
    // The cropper can only show the part of the starting square in the photo
    await crop( {
      startCrop: {
        x: 0, y: -0.1, w: 0.9, h: 1.2,
      },
      crop: {
        x: 0, y: 0, w: 0.9, h: 1,
      },
    } );

    expect( puts( "import_crops" )[0].kind ).toEqual( "accepted" );
  } );

  it.each( [
    ["sized by the upload-size button", { uploadSized: true }],
    ["the detector didn't run for", { detection: undefined }],
  ] )( "leaves out a crop %s", async ( _, changes ) => {
    await crop( changes );

    expect( saveDetectionCopy ).not.toHaveBeenCalled( );
    expect( mockFetch ).not.toHaveBeenCalled( );
  } );

  it( "keeps nothing of anyone else's", async ( ) => {
    ( isCurrentUser as jest.Mock ).mockResolvedValue( false );
    await crop( );

    expect( saveDetectionCopy ).not.toHaveBeenCalled( );
    expect( mockFetch ).not.toHaveBeenCalled( );
  } );

  it( "waits for Wi-Fi", async ( ) => {
    ( NetInfo.fetch as jest.Mock ).mockResolvedValue( { type: "cellular" } );
    await crop( );
    expect( mockFetch ).not.toHaveBeenCalled( );

    ( NetInfo.fetch as jest.Mock ).mockResolvedValue( { type: "wifi" } );
    await sendImportCrops( );
    expect( puts( "import_crops" ) ).toHaveLength( 1 );
  } );

  it( "retries a label that failed without sending its photo again", async ( ) => {
    mockFetch.mockImplementation( async url => ( { ok: url.includes( "import_crop_images" ) } ) );
    await crop( );
    mockFetch.mockClear( );
    mockFetch.mockResolvedValue( { ok: true } );
    await sendImportCrops( );
    await sendImportCrops( );

    expect( puts( "import_crop_images" ) ).toHaveLength( 0 );
    expect( puts( "import_crops" ) ).toHaveLength( 1 );
  } );

  it( "corrects the label of a photo cropped again", async ( ) => {
    await crop( { photoKey: "again" } );
    const recrop = { ...START, w: 0.3, h: 0.3 };
    await crop( { photoKey: "again", detection: undefined, crop: recrop } );

    expect( puts( "import_crop_images" ) ).toHaveLength( 1 );
    expect( puts( "import_crops" ).map( label => label.crop ) ).toEqual( [CORRECTED, recrop] );
  } );

  it( "resolves when the photo can't be copied", async ( ) => {
    saveDetectionCopy.mockRejectedValue( new Error( "unreadable" ) );
    await crop( );

    expect( mockFetch ).not.toHaveBeenCalled( );
  } );

  it( "stops at the limit for each kind", async ( ) => {
    for ( let i = 0; i <= SAMPLE_LIMITS.accepted; i += 1 ) {
      // eslint-disable-next-line no-await-in-loop
      await crop( { crop: START } );
    }
    expect( saveDetectionCopy.mock.calls.length ).toBeLessThanOrEqual( SAMPLE_LIMITS.accepted );
    saveDetectionCopy.mockClear( );
    await crop( { crop: START } );
    expect( saveDetectionCopy ).not.toHaveBeenCalled( );
    await crop( );
    expect( saveDetectionCopy ).toHaveBeenCalledTimes( 1 );
  } );
} );
