import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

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
const write = callback => safeRealmWrite( realm( ), callback, "whyStagedIsKept test" );

const mockExpire = jest.fn( async ( ) => undefined );
jest.mock( "sharedHelpers/usbStaging", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/usbStaging" ),
  expireStagedPhotos: ( ...args ) => mockExpire( ...args ),
} ) );

const {
  onObservationsChanged, setQueuedDeletionAlbumSource,
} = jest.requireActual( "sharedHelpers/queuedDeletionAlbum" );

const DAY_MS = 24 * 60 * 60 * 1000;
const uri = name => `file:///old/container/usbStaging/${name}`;

const createObservation = ( uuid, names, synced = false ) => write( ( ) => {
  realm( ).create( "Observation", {
    uuid,
    observationPhotos: names.map( name => ( {
      uuid: `${uuid}-${name}`,
      originalDevicePhotoUri: uri( name ),
      _synced_at: synced
        ? new Date( )
        : null,
    } ) ),
  } );
  return null;
} );

const deleteObservation = uuid => write( ( ) => {
  realm( ).delete( realm( ).objectForPrimaryKey( "Observation", uuid ) );
} );

const recordAll = ( ) => {
  const observations = realm( ).objects( "Observation" );
  onObservationsChanged( observations, {
    insertions: [...observations.keys( )], newModifications: [], deletions: [],
  } );
};

const whyKept = async ( name, stagedAt = Date.now( ) ) => {
  mockExpire.mockClear( );
  jest.useFakeTimers( { doNotFake: ["setImmediate", "nextTick", "Date"] } );
  setQueuedDeletionAlbumSource( realm( ) );
  jest.advanceTimersByTime( 2000 );
  jest.useRealTimers( );
  await new Promise( resolve => { setImmediate( resolve ); } );
  return mockExpire.mock.calls[0][1]( name, stagedAt );
};

describe( "why a staged photo without a clock is kept", ( ) => {
  beforeEach( ( ) => {
    write( ( ) => realm( ).deleteAll( ) );
    createObservation( "other", ["0_OTHER.JPG"] );
  } );

  it( "keeps a photo still on an observation", async ( ) => {
    createObservation( "a", ["1_A.JPG"] );
    createObservation( "b", ["1_B.JPG"], true );
    recordAll( );
    expect( await whyKept( "1_A.JPG" ) ).toBe( "notUploaded" );
    expect( await whyKept( "1_B.JPG" ) ).toBe( "uploaded" );
  } );

  it( "lets a photo go once its observation is deleted", async ( ) => {
    createObservation( "c", ["1_C.JPG"] );
    recordAll( );
    deleteObservation( "c" );
    expect( await whyKept( "1_C.JPG" ) ).toBe( "unused" );
  } );

  it( "keeps a photo that moved to another observation", async ( ) => {
    createObservation( "d", ["1_D.JPG"] );
    recordAll( );
    deleteObservation( "d" );
    createObservation( "e", ["1_D.JPG"] );
    expect( await whyKept( "1_D.JPG" ) ).toBe( "notUploaded" );
  } );

  it( "keeps everything while there are no observations at all", async ( ) => {
    createObservation( "f", ["1_F.JPG"] );
    recordAll( );
    write( ( ) => realm( ).deleteAll( ) );
    expect( await whyKept( "1_F.JPG" ) ).toBe( "unknown" );
  } );

  it( "never lets go of a photo that was never on an observation", async ( ) => {
    const monthAgo = Date.now( ) - 30 * DAY_MS;
    // Recorded as imported, which doesn't hide it from the picker
    write( ( ) => realm( ).create( "UploadedDevicePhotoUri", {
      uri: uri( "1_RECORDED.JPG" ), uploadedAt: new Date( ),
    } ) );
    expect( await whyKept( "1_NEW.JPG" ) ).toBe( "recent" );
    expect( await whyKept( "1_OFFERED.JPG", monthAgo ) ).toBe( "offered" );
    expect( await whyKept( "1_RECORDED.JPG", monthAgo ) ).toBe( "offered" );
  } );
} );
