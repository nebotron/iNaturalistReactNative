import { MMKV } from "react-native-mmkv";
import backfillCameraInfo, { backfillDownloadedCameraInfo } from "sharedHelpers/backfillCameraInfo";
import { readLibraryCameraInfo } from "sharedHelpers/findLibraryOriginal";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

jest.mock( "sharedHelpers/findLibraryOriginal", ( ) => ( {
  libraryOriginalQuery: obsPhoto => obsPhoto.uuid,
  readLibraryCameraInfo: jest.fn( async ( ) => ( { camera: "Canon EOS R7" } ) ),
} ) );
jest.mock( "sharedHelpers/photoCameraInfo", ( ) => ( {
  readCameraInfo: jest.fn( async ( ) => null ),
} ) );

// UNIQUE REALM SETUP
const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );
// /UNIQUE REALM SETUP

const realm = ( ) => global.mockRealms[mockRealmIdentifier];
const MINUTE_MS = 60 * 1000;

// Made on the server long ago, and downloaded at syncedAt
const download = ( uuid, syncedAt ) => safeRealmWrite( realm( ), ( ) => {
  realm( ).create( "Observation", {
    uuid,
    _created_at: new Date( 0 ),
    _synced_at: new Date( syncedAt ),
    observationPhotos: [{ uuid: `${uuid}-photo` }],
  } );
  return null;
}, "backfillDownloadedCameraInfo test" );

const photosRead = ( ) => readLibraryCameraInfo.mock.calls.map( ( [query] ) => query );

describe( "backfillDownloadedCameraInfo", ( ) => {
  it( "reads every photo once, then only newly downloaded ones", async ( ) => {
    download( "first", Date.now( ) - MINUTE_MS );
    await backfillDownloadedCameraInfo( realm( ) );
    expect( photosRead( ) ).toEqual( ["first-photo"] );

    readLibraryCameraInfo.mockClear( );
    download( "before-last-scan", Date.now( ) - MINUTE_MS );
    download( "new", Date.now( ) + MINUTE_MS );
    await backfillDownloadedCameraInfo( realm( ) );
    expect( photosRead( ) ).toEqual( ["new-photo"] );
    expect( realm( ).objectForPrimaryKey( "Observation", "new" ).observationPhotos[0].cameraInfo )
      .toBe( JSON.stringify( { camera: "Canon EOS R7" } ) );
  } );

  it( "doesn't start again while still going", async ( ) => {
    readLibraryCameraInfo.mockClear( );
    let finishRead;
    readLibraryCameraInfo.mockImplementationOnce( ( ) => new Promise( resolve => {
      finishRead = resolve;
    } ) );
    download( "slow", Date.now( ) + MINUTE_MS );
    const first = backfillDownloadedCameraInfo( realm( ) );
    await new Promise( resolve => { setImmediate( resolve ); } );
    const set = jest.spyOn( MMKV.prototype, "set" );
    await backfillDownloadedCameraInfo( realm( ) );
    expect( set ).not.toHaveBeenCalled( );
    expect( photosRead( ) ).toEqual( ["slow-photo"] );
    set.mockRestore( );
    finishRead( null );
    await first;
  } );

  it( "reads a photo it got nothing from again once it's on screen", async ( ) => {
    readLibraryCameraInfo.mockClear( );
    const observation = realm( ).objectForPrimaryKey( "Observation", "slow" );
    await backfillCameraInfo( realm( ), [observation], 1 );
    expect( photosRead( ) ).toEqual( ["slow-photo"] );
    expect( observation.observationPhotos[0].cameraInfo )
      .toBe( JSON.stringify( { camera: "Canon EOS R7" } ) );
  } );

  it( "goes over the same observations again when a scan was cut short", async ( ) => {
    const setNumber = jest.spyOn( MMKV.prototype, "set" );
    const closing = {
      objects: ( ) => ( {
        filtered: ( ) => ( {
          sorted: ( ) => [{ observationPhotos: [{ uuid: "cut-short", isValid: ( ) => true }] }],
        } ),
      } ),
      isClosed: true,
      write: jest.fn( ),
    };
    await backfillDownloadedCameraInfo( closing );
    expect( closing.write ).not.toHaveBeenCalled( );
    expect( setNumber ).not.toHaveBeenCalled( );
    setNumber.mockRestore( );
  } );
} );
