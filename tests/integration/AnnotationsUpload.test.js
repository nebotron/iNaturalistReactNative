import inatjs from "inaturalistjs";
import Observation from "realmModels/Observation";
import factory, { makeResponse } from "tests/factory";
import faker from "tests/helpers/faker";
import setupUniqueRealm from "tests/helpers/uniqueRealm";
import uploadAnnotations from "uploaders/annotationsUploader";

// UNIQUE REALM SETUP
const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll }
  = setupUniqueRealm( mockRealmIdentifier );
jest.mock( "realmModels/index", () => mockRealmModelsIndex );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );
// /UNIQUE REALM SETUP

const realm = ( ) => global.mockRealms[__filename];
const opts = { api_token: "test-token" };
const scat = { controlled_attribute_id: 22, controlled_value_id: 25 };

const apiError = status => Object.assign( new Error( ), {
  response: { status, url: "", json: async ( ) => ( { status } ) },
} );

const saveRemote = annotations => {
  const remote = factory( "RemoteObservation", { annotations } );
  Observation.upsertRemoteObservations( [remote], realm( ) );
  return remote;
};
const find = uuid => realm( ).objectForPrimaryKey( "Observation", uuid );
const edit = ( uuid, annotations ) => Observation.saveLocalObservationForUpload(
  { ...find( uuid ).toJSON( ), annotations },
  realm( ),
);
const isUnsynced = uuid => Observation.filterUnsyncedObservations( realm( ) )
  .some( obs => obs.uuid === uuid );

beforeEach( ( ) => {
  inatjs.annotations.create.mockReset( );
  inatjs.annotations.delete.mockReset( );
} );

it( "uploads a new annotation and keeps the server's uuid for it", async ( ) => {
  const { uuid } = saveRemote( [] );
  await edit( uuid, [{ uuid: faker.string.uuid( ), ...scat }] );
  expect( isUnsynced( uuid ) ).toBe( true );
  expect( find( uuid ).needsSync( ) ).toBe( true );

  const serverUUID = faker.string.uuid( );
  inatjs.annotations.create.mockResolvedValue( makeResponse( [{ uuid: serverUUID }] ) );
  await uploadAnnotations( uuid, find( uuid ), opts, realm( ) );

  expect( inatjs.annotations.create ).toHaveBeenCalledWith(
    { resource_type: "Observation", resource_id: uuid, ...scat },
    opts,
  );
  expect( find( uuid ).annotations[0].uuid ).toBe( serverUUID );
  expect( find( uuid ).annotations[0].needsSync( ) ).toBe( false );

  // Nothing left to send
  await uploadAnnotations( uuid, find( uuid ), opts, realm( ) );
  expect( inatjs.annotations.create ).toHaveBeenCalledTimes( 1 );
} );

it( "deletes a removed annotation before adding its replacement", async ( ) => {
  const alive = {
    uuid: faker.string.uuid( ), controlled_attribute_id: 17, controlled_value_id: 18,
  };
  const { uuid } = saveRemote( [alive] );
  await edit( uuid, [
    { uuid: faker.string.uuid( ), controlled_attribute_id: 17, controlled_value_id: 19 },
    { ...find( uuid ).toJSON( ).annotations[0], _pendingRemoval: true },
  ] );
  inatjs.annotations.create.mockResolvedValue( makeResponse( [{ uuid: faker.string.uuid( ) }] ) );
  await uploadAnnotations( uuid, find( uuid ), opts, realm( ) );

  expect( inatjs.annotations.delete ).toHaveBeenCalledWith( { id: alive.uuid }, opts );
  expect( inatjs.annotations.delete.mock.invocationCallOrder[0] )
    .toBeLessThan( inatjs.annotations.create.mock.invocationCallOrder[0] );
  expect( find( uuid ).annotations.map( a => a.controlled_value_id ) ).toEqual( [19] );
} );

it( "drops an annotation the server rejects", async ( ) => {
  const { uuid } = saveRemote( [] );
  await edit( uuid, [{ uuid: faker.string.uuid( ), ...scat }] );
  inatjs.annotations.create.mockRejectedValue( apiError( 422 ) );
  await uploadAnnotations( uuid, find( uuid ), opts, realm( ) );
  expect( find( uuid ).annotations ).toHaveLength( 0 );
} );

it( "keeps an annotation to try again after any other error", async ( ) => {
  const { uuid } = saveRemote( [] );
  await edit( uuid, [{ uuid: faker.string.uuid( ), ...scat }] );
  inatjs.annotations.create.mockRejectedValue( apiError( 500 ) );
  await expect( uploadAnnotations( uuid, find( uuid ), opts, realm( ) ) ).rejects.toThrow( );
  expect( find( uuid ).annotations[0].needsSync( ) ).toBe( true );
} );

it( "keeps saved annotations when a list response leaves them out", ( ) => {
  const { annotations, ...remote } = saveRemote( [{
    uuid: faker.string.uuid( ), ...scat, user_id: 1,
  }] );
  Observation.upsertRemoteObservations( [{ ...remote, description: "new" }], realm( ) );
  expect( find( remote.uuid ).description ).toBe( "new" );
  expect( find( remote.uuid ).annotations[0].uuid ).toBe( annotations[0].uuid );
} );
