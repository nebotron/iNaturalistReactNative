import { unlink } from "@dr.pogodin/react-native-fs";
import { photoUploadPath } from "appConstants/paths";
import { NativeModules } from "react-native";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useStore from "stores/useStore";
import factory from "tests/factory";
import setupUniqueRealm from "tests/helpers/uniqueRealm";
import releaseUploadedPhotos from "uploaders/utils/releaseUploadedPhotos";

const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );

const realm = ( ) => global.mockRealms[mockRealmIdentifier];
const cachedSources = jest.fn( );
const UPDATED = new Date( "2026-12-01T00:00:00Z" );
const SYNCED = new Date( "2026-12-02T00:00:00Z" );
const cachedUrl = "https://example.org/photos/7/original.jpg";
const uploadedFile = `${photoUploadPath}/abc.jpg`;

const createObservation = ( photo = {}, obsPhoto = {} ) => {
  const observation = factory( "LocalObservation", {
    _synced_at: SYNCED,
    observationSounds: [],
    observationPhotos: [factory( "LocalObservationPhoto", {
      _synced_at: SYNCED,
      photo: factory( "LocalPhoto", {
        url: "https://example.org/photos/7/square.jpg",
        // From before an app update moved the container
        localFilePath: "file:///old/photoUploads/abc.jpg",
        _synced_at: SYNCED,
        _updated_at: UPDATED,
        ...photo,
      } ),
      ...obsPhoto,
    } )],
  } );
  safeRealmWrite( realm( ), ( ) => {
    realm( ).create( "Observation", observation );
  }, "seed releaseUploadedPhotos test" );
  return observation.uuid;
};

const savedPhoto = uuid => realm( )
  .objectForPrimaryKey( "Observation", uuid ).observationPhotos[0].photo;

const expectKept = uuid => {
  expect( unlink ).not.toHaveBeenCalled( );
  expect( savedPhoto( uuid ).localFilePath ).toMatch( /photoUploads\/abc.jpg$/ );
};

describe( "releaseUploadedPhotos", ( ) => {
  beforeEach( ( ) => {
    unlink.mockClear( );
    cachedSources.mockReset( );
    cachedSources.mockImplementation( async urls => urls );
    NativeModules.FasterImageViewManager = { cachedSources };
    useStore.setState( { currentObservation: null, observations: [], groupedPhotos: [] } );
    safeRealmWrite( realm( ), ( ) => realm( ).deleteAll( ), "clear releaseUploadedPhotos test" );
  } );

  it( "deletes an uploaded photo's file and forgets its path once it is cached", async ( ) => {
    const uuid = createObservation( );
    await releaseUploadedPhotos( realm( ), uuid );
    expect( cachedSources ).toHaveBeenCalledWith( [cachedUrl] );
    expect( unlink ).toHaveBeenCalledTimes( 1 );
    expect( unlink ).toHaveBeenCalledWith( uploadedFile );
    expect( savedPhoto( uuid ).localFilePath ).toBeNull( );
  } );

  it( "keeps a photo that isn't in the image cache", async ( ) => {
    cachedSources.mockResolvedValue( [] );
    const uuid = createObservation( );
    await releaseUploadedPhotos( realm( ), uuid );
    expectKept( uuid );
  } );

  it( "keeps photos where the cache can't be asked, as on Android", async ( ) => {
    NativeModules.FasterImageViewManager = {};
    const uuid = createObservation( );
    await releaseUploadedPhotos( realm( ), uuid );
    expectKept( uuid );
  } );

  it.each( [
    ["not uploaded", { _synced_at: null }, {}],
    ["edited since it uploaded", { _updated_at: new Date( "2026-12-03T00:00:00Z" ) }, {}],
    ["not attached yet", {}, { _synced_at: null }],
  ] )( "keeps a photo %s", async ( _name, photo, obsPhoto ) => {
    const uuid = createObservation( photo, obsPhoto );
    await releaseUploadedPhotos( realm( ), uuid );
    expectKept( uuid );
  } );

  it( "keeps a photo edited while the cache was being asked", async ( ) => {
    const uuid = createObservation( );
    cachedSources.mockImplementation( async urls => {
      safeRealmWrite( realm( ), ( ) => {
        savedPhoto( uuid )._updated_at = new Date( "2026-12-03T00:00:00Z" );
      }, "edit in releaseUploadedPhotos test" );
      return urls;
    } );
    await releaseUploadedPhotos( realm( ), uuid );
    expectKept( uuid );
  } );

  it( "keeps the photos of an observation open for editing", async ( ) => {
    const uuid = createObservation( );
    useStore.setState( { observations: [{ uuid }] } );
    await releaseUploadedPhotos( realm( ), uuid );
    expectKept( uuid );
  } );

  it( "keeps a file an unfinished Group Photos import uses", async ( ) => {
    const uuid = createObservation( );
    useStore.setState( {
      groupedPhotos: [{ photos: [{ image: { uri: `file://${uploadedFile}` } }] }],
    } );
    await releaseUploadedPhotos( realm( ), uuid );
    expectKept( uuid );
  } );

  it( "keeps a file another observation uses", async ( ) => {
    const uuid = createObservation( );
    createObservation( );
    await releaseUploadedPhotos( realm( ), uuid );
    expectKept( uuid );
  } );

  it( "never fails the upload", async ( ) => {
    cachedSources.mockRejectedValue( new Error( "no cache" ) );
    const uuid = createObservation( );
    await expect( releaseUploadedPhotos( realm( ), uuid ) ).resolves.toBeUndefined( );
    expectKept( uuid );
  } );
} );
