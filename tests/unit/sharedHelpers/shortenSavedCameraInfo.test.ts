import fs from "fs";
import os from "os";
import path from "path";
import { AppState } from "react-native";
import Realm from "realm";
import type { RealmObservation } from "realmModels/types";
import { shortenCameraInfo } from "sharedHelpers/savedCameraInfo";
import shortenSavedCameraInfo from "sharedHelpers/shortenSavedCameraInfo";

const { default: realmConfig } = jest.requireActual( "realmModels/index" );

const OLD = JSON.stringify( { camera: "Canon EOS R7", metadata: [["Flash", "16"]] } );
const SHORT = shortenCameraInfo( OLD );

const mockError = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      info: jest.fn( ),
      error: ( ...args: unknown[] ) => mockError( ...args ),
    } ),
  },
} ) );

describe( "shortenSavedCameraInfo", ( ) => {
  let dir: string;
  let realm: Realm;
  const { currentState } = AppState;

  const save = ( uuid: string, infos: ( string | null )[] ) => realm.write( ( ) => {
    realm.create( "Observation", {
      uuid,
      observationPhotos: infos.map( ( cameraInfo, i ) => ( { uuid: `${uuid}-${i}`, cameraInfo } ) ),
    } );
  } );
  const saved = ( ) => realm.objects<RealmObservation>( "Observation" ).map(
    observation => Array.from( observation.observationPhotos ?? [], photo => photo.cameraInfo ),
  ).flat( );

  beforeEach( ( ) => {
    AppState.currentState = "background";
    dir = fs.mkdtempSync( path.join( os.tmpdir( ), "shortenCameraInfo-" ) );
    realm = new Realm( { ...realmConfig, path: path.join( dir, "db.realm" ) } );
  } );

  afterEach( ( ) => {
    AppState.currentState = currentState;
    if ( !realm.isClosed ) realm.close( );
    fs.rmSync( dir, { recursive: true, force: true } );
  } );

  it( "stops when the database is closed meanwhile", async ( ) => {
    for ( let i = 0; i < 250; i += 1 ) save( `${i}`, [OLD] );
    const shortening = shortenSavedCameraInfo( realm );
    realm.close( );
    await shortening;
    expect( mockError ).not.toHaveBeenCalled( );
  } );

  // One test, as having finished is remembered
  it( "stops when the app is opened, goes on the next time, and finishes once", async ( ) => {
    for ( let i = 0; i < 450; i += 1 ) save( `${i}`, [OLD] );
    save( "mixed", [null, SHORT, OLD, "{}"] );

    const shortening = shortenSavedCameraInfo( realm );
    AppState.currentState = "active";
    await shortening;
    expect( saved( ).filter( info => info === SHORT ) ).toHaveLength( 201 );

    AppState.currentState = "background";
    await shortenSavedCameraInfo( realm );
    expect( saved( ) ).toEqual( [...Array( 450 ).fill( SHORT ), null, SHORT, SHORT, "{}"] );

    save( "later", [OLD] );
    await shortenSavedCameraInfo( realm );
    expect( saved( ).at( -1 ) ).toBe( OLD );
    expect( mockError ).not.toHaveBeenCalled( );
  } );
} );
