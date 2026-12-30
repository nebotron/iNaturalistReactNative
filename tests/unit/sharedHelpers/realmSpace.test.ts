import fs from "fs";
import os from "os";
import path from "path";
import Realm from "realm";
import { getRealmContents, shouldCompactRealm } from "sharedHelpers/realmSpace";

const { default: realmConfig } = jest.requireActual( "realmModels/index" );

const MB = 1024 * 1024;

describe( "shouldCompactRealm", ( ) => {
  it( "compacts only a large file with a lot of free space", ( ) => {
    expect( shouldCompactRealm( 50 * MB, 30 * MB ) ).toBe( true );
    expect( shouldCompactRealm( 50 * MB, 40 * MB ) ).toBe( false );
    expect( shouldCompactRealm( 5 * MB, 1 * MB ) ).toBe( false );
  } );
} );

describe( "the app's Realm file", ( ) => {
  let dir: string;
  let realm: Realm | undefined;

  beforeEach( ( ) => { dir = fs.mkdtempSync( path.join( os.tmpdir( ), "realmSpace-" ) ); } );

  afterEach( ( ) => {
    realm?.close( );
    fs.rmSync( dir, { recursive: true, force: true } );
  } );

  it( "opens a file that never had image records", ( ) => {
    const file = path.join( dir, "db.realm" );
    new Realm( { path: file, schemaVersion: 80, schema: realmConfig.schema } ).close( );
    realm = new Realm( { ...realmConfig, path: file } );
    expect( realm.schemaVersion ).toBe( realmConfig.schemaVersion );
  } );

  it( "drops the image records of version 86 and shrinks at the next launch", ( ) => {
    const file = path.join( dir, "db.realm" );
    const old = new Realm( {
      path: file,
      schemaVersion: 86,
      schema: [...realmConfig.schema, {
        name: "InputImageRecord",
        primaryKey: "uuid",
        properties: { uuid: "string", originalUri: "string" },
      }],
    } );
    old.write( ( ) => {
      old.create( "Observation", {
        uuid: "kept",
        comments: [{ uuid: "comment-1" }, { uuid: "comment-2" }],
      } );
      for ( let i = 0; i < 12000; i += 1 ) {
        old.create( "InputImageRecord", { uuid: `${i}`, originalUri: `${i}`.repeat( 250 ) } );
      }
    } );
    old.close( );
    const sizeBefore = fs.statSync( file ).size;
    expect( sizeBefore ).toBeGreaterThan( 10 * MB );

    new Realm( { ...realmConfig, path: file } ).close( );
    realm = new Realm( { ...realmConfig, path: file } );

    expect( fs.statSync( file ).size ).toBeLessThan( sizeBefore / 5 );
    expect( realm.objectForPrimaryKey( "Observation", "kept" ) ).not.toBeNull( );
    const contents = getRealmContents( realm );
    const rows = JSON.parse( contents.realmRows ?? "" );
    expect( rows.Observation ).toBe( 1 );
    expect( rows ).not.toHaveProperty( "InputImageRecord" );
    expect( JSON.parse( contents.realmPerObservation ?? "" ) ).toMatchObject( { comments: 2 } );
    expect( contents.realmUsedBytes ).toBeLessThan( contents.realmOpenBytes ?? 0 );
  } );
} );
