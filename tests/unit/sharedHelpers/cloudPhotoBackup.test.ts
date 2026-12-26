import type * as CloudPhotoBackup from "sharedHelpers/cloudPhotoBackup";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";

const mockWriteDocument = jest.fn( async ( _name: string, _json: string ) => true );
jest.mock( "sharedHelpers/cloudStore", ( ) => ( {
  cloud: {
    writeDocument: ( name: string, json: string ) => mockWriteDocument( name, json ),
    update: jest.fn( async ( ) => true ),
  },
  // Every document looks new, so each rebuild writes one
  hash: jest.fn( ( ) => String( Math.random( ) ) ),
  wait: jest.fn( ),
} ) );

let realm: Parameters<typeof CloudPhotoBackup.backUpDevicePhotos>[0];
let backUpDevicePhotos: typeof CloudPhotoBackup.backUpDevicePhotos;
beforeAll( ( ) => {
  // Opened by tests/realm.setup.js, which also loads cloudPhotoBackup before
  // this file's mock applies, so load a fresh copy that sees it,
  ( { realm } = global as unknown as { realm: typeof realm } );
  // on the same copy of Realm, which can't be loaded twice.
  const loadedRealm = jest.requireActual( "realm" );
  jest.isolateModules( ( ) => {
    jest.doMock( "realm", ( ) => loadedRealm );
    ( { backUpDevicePhotos } = jest.requireActual<typeof CloudPhotoBackup>(
      "sharedHelpers/cloudPhotoBackup",
    ) );
  } );
} );

const write = ( action: ( ) => void ) => safeRealmWrite( realm, action, "cloudPhotoBackup test" );
const save = ( observation: object ) => write( ( ) => {
  realm.create( "Observation", observation, "modified" as never );
} );
// Realm tells listeners after the write
const settle = ( ) => new Promise( resolve => { setTimeout( resolve, 100 ); } );
const documentsAfter = async ( action: ( ) => void ) => {
  mockWriteDocument.mockClear( );
  action( );
  await settle( );
  await backUpDevicePhotos( realm );
  return mockWriteDocument.mock.calls.length;
};

describe( "backUpDevicePhotos", ( ) => {
  const photo = { uuid: "photo-1", cameraInfo: "{}" };

  it( "rebuilds the document only when a photo's record changed", async ( ) => {
    save( { uuid: "backup-1", observationPhotos: [photo] } );
    expect( await documentsAfter( ( ) => undefined ) ).toBe( 1 );
    await settle( );
    await backUpDevicePhotos( realm );

    // What an upload changes
    expect( await documentsAfter( ( ) => write( ( ) => {
      const observation = realm.objectForPrimaryKey<{
        uuid: string;
        _synced_at: Date; needs_sync: boolean; observationPhotos: { _synced_at: Date }[];
      }>( "Observation", "backup-1" );
      if ( !observation ) throw new Error( "backup-1 is missing" );
      observation._synced_at = new Date( );
      observation.needs_sync = false;
      observation.observationPhotos[0]._synced_at = new Date( );
    } ) ) ).toBe( 0 );

    expect( await documentsAfter( ( ) => write( ( ) => {
      const observation = realm.objectForPrimaryKey<{
        uuid: string;
        observationPhotos: { cameraInfo: string }[];
      }>( "Observation", "backup-1" );
      if ( !observation ) throw new Error( "backup-1 is missing" );
      observation.observationPhotos[0].cameraInfo = "{\"iso\":100}";
    } ) ) ).toBe( 1 );

    expect( await documentsAfter( ( ) => save( {
      uuid: "backup-2", observationPhotos: [{ uuid: "photo-2", originalDevicePhotoUri: "ph://2" }],
    } ) ) ).toBe( 1 );

    expect( await documentsAfter( ( ) => write( ( ) => {
      realm.delete( realm.objectForPrimaryKey( "Observation", "backup-2" ) );
    } ) ) ).toBe( 1 );
  } );
} );
