import { readFile, unlink } from "@dr.pogodin/react-native-fs";
import NetInfo from "@react-native-community/netinfo";
import { waitFor } from "@testing-library/react-native";
import { isCurrentUser } from "components/LoginSignUp/AuthenticationService";
import { NativeModules } from "react-native";
import Config from "react-native-config";
import type * as ImportCropSamples from "sharedHelpers/importCropSamples";
import {
  deleteImportCrop, getImportCrops, relabelImportCrop, SAMPLE_LIMITS,
  saveImportCrop, sendImportCrops,
} from "sharedHelpers/importCropSamples";

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  isCurrentUser: jest.fn( async ( ) => true ),
} ) );

// One store per id, as on a device
jest.mock( "react-native-mmkv", ( ) => {
  const { MMKV: MockMMKV } = jest.requireActual( "react-native-mmkv" );
  const stores = new Map( );
  return {
    ...jest.requireActual( "react-native-mmkv" ),
    // Not a jest.fn, whose implementation is reset before each test
    MMKV: function SharedMMKV( { id } = { id: "default" } ) {
      if ( !stores.has( id ) ) stores.set( id, new MockMMKV( { id } ) );
      return stores.get( id );
    },
  };
} );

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
  it.each( [
    ["brings back the photo of one sent before photos were kept", 4000, 1],
    ["leaves out one whose photo is only on the phone cropped", 3000, 0],
  ] )( "%s", async ( _, width, shown ) => {
    const imageSize = jest.fn( async ( ) => ( { width, height: 3000 } ) );
    let importCrops = {} as typeof ImportCropSamples;
    // Loaded afresh for the shared stores above, which setup files' imports miss
    jest.isolateModules( ( ) => {
      const native = jest.requireActual( "react-native" ).NativeModules;
      native.ImageCropper = { saveDetectionCopy, imageSize };
      const { MMKV } = jest.requireMock( "react-native-mmkv" );
      // As an earlier version left it
      new MMKV( { id: "import-crop-samples" } ).set( "/device/old.jpg", JSON.stringify( {
        id: "old",
        batch: 1,
        kind: "corrected",
        crop: CORRECTED,
        startCrop: START,
        width: 4000,
        height: 3000,
        imageSent: true,
        croppedAt: 1,
      } ) );
      importCrops = jest.requireActual( "sharedHelpers/importCropSamples" );
    } );
    expect( importCrops.getImportCrops( ) ).toHaveLength( 0 );
    await importCrops.recoverImportCropImages( );

    expect( imageSize ).toHaveBeenCalledTimes( 1 );
    expect( importCrops.getImportCrops( ) ).toHaveLength( shown );
    expect( saveDetectionCopy ).toHaveBeenCalledTimes( shown );
    expect( mockFetch ).not.toHaveBeenCalled( );
  } );

  it( "tells the crop log once of photos brought back together", async ( ) => {
    let importCrops = {} as typeof ImportCropSamples;
    jest.isolateModules( ( ) => {
      const native = jest.requireActual( "react-native" ).NativeModules;
      native.ImageCropper = {
        saveDetectionCopy, imageSize: async ( ) => ( { width: 4000, height: 3000 } ),
      };
      const { MMKV } = jest.requireMock( "react-native-mmkv" );
      ["a", "b", "c"].forEach( id => {
        new MMKV( { id: "import-crop-samples" } ).set( `/device/${id}.jpg`, JSON.stringify( {
          id,
          batch: 1,
          kind: "corrected",
          crop: CORRECTED,
          startCrop: START,
          width: 4000,
          height: 3000,
          imageSent: true,
          croppedAt: 1,
        } ) );
      } );
      importCrops = jest.requireActual( "sharedHelpers/importCropSamples" );
    } );
    const listener = jest.fn( );
    const unsubscribe = importCrops.subscribeImportCrops( listener );
    await importCrops.recoverImportCropImages( );
    unsubscribe( );

    expect( importCrops.getImportCrops( ).map( ( { url } ) => url.split( "/" ).pop( ) ) )
      .toEqual( expect.arrayContaining( ["a.jpg", "b.jpg", "c.jpg"] ) );
    expect( listener ).toHaveBeenCalledTimes( 1 );
  } );

  it( "sends the photo, then its label, keeping its copy, without the photo's uri", async ( ) => {
    await crop( );

    expect( mockFetch.mock.calls.map( ( [url] ) => url.split( "/" )[3] ) )
      .toEqual( ["import_crop_images", "import_crops"] );
    expect( puts( "import_crops" )[0] ).toMatchObject( {
      kind: "corrected", crop: CORRECTED, startCrop: START, session: "session",
    } );
    expect( JSON.stringify( puts( "import_crops" ) ) ).not.toMatch( /ph:|file:/ );
    expect( unlink ).not.toHaveBeenCalled( );
    expect( getImportCrops( ) ).toEqual( [expect.objectContaining( CORRECTED )] );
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

  it( "sends a label corrected in the crop log", async ( ) => {
    await crop( );
    const [{ url }] = getImportCrops( ).slice( -1 );
    mockFetch.mockClear( );
    relabelImportCrop( url, START );
    await sendImportCrops( );

    expect( puts( "import_crop_images" ) ).toHaveLength( 0 );
    expect( puts( "import_crops" ) ).toEqual( [
      expect.objectContaining( { crop: START, kind: "accepted" } ),
    ] );
    expect( getImportCrops( ).find( entry => entry.url === url ) ).toMatchObject( START );
  } );

  it( "deletes the photo and label from Firebase, trying again if that fails", async ( ) => {
    await crop( );
    const [{ url }] = getImportCrops( ).slice( -1 );
    mockFetch.mockClear( );
    mockFetch.mockResolvedValue( { ok: false } );
    deleteImportCrop( url );
    await sendImportCrops( );
    expect( getImportCrops( ).some( entry => entry.url === url ) ).toBe( false );
    expect( unlink ).toHaveBeenCalledTimes( 1 );

    mockFetch.mockClear( );
    mockFetch.mockResolvedValue( { ok: true } );
    await sendImportCrops( );
    await sendImportCrops( );
    expect( puts( "import_crops" ) ).toEqual( [null] );
    expect( puts( "import_crop_images" ) ).toEqual( [null] );
  } );

  it( "doesn't bring back one deleted while its photo was being sent", async ( ) => {
    const before = getImportCrops( ).length;
    let finishImage: ( response: object ) => void = ( ) => undefined;
    mockFetch.mockImplementationOnce( ( ) => new Promise( resolve => { finishImage = resolve; } ) );
    const cropping = crop( );
    await waitFor( ( ) => expect( mockFetch ).toHaveBeenCalled( ) );
    deleteImportCrop( getImportCrops( ).slice( -1 )[0].url );
    finishImage( { ok: true } );
    await cropping;

    expect( getImportCrops( ) ).toHaveLength( before );
    expect( puts( "import_crops" ) ).toEqual( [null] );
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
