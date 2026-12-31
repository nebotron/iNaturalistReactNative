import fs from "fs";
import os from "os";
import path from "path";
import Realm from "realm";
import { getPhotoMetadataStats, logPhotoMetadataStats } from "sharedHelpers/photoMetadataStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      info: jest.fn( ),
      error: jest.fn( ),
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

const { default: realmConfig } = jest.requireActual( "realmModels/index" );

describe( "photoMetadataStats", ( ) => {
  let dir: string;
  let realm: Realm;

  const save = ( uuid: string, infos: ( string | null )[] ) => realm.write( ( ) => {
    realm.create( "Observation", {
      uuid,
      observationPhotos: infos.map( ( cameraInfo, i ) => ( { uuid: `${uuid}-${i}`, cameraInfo } ) ),
    } );
  } );

  beforeEach( ( ) => {
    mockInfoWithExtra.mockClear( );
    dir = fs.mkdtempSync( path.join( os.tmpdir( ), "photoMetadata-" ) );
    realm = new Realm( { ...realmConfig, path: path.join( dir, "db.realm" ) } );
  } );

  afterEach( ( ) => {
    if ( !realm.isClosed ) realm.close( );
    fs.rmSync( dir, { recursive: true, force: true } );
  } );

  it( "counts every tag, even one on a single photo of many", async ( ) => {
    const common = JSON.stringify( {
      camera: "Canon EOS R7",
      iso: "100",
      metadata: [["Flash", "16"]],
    } );
    for ( let i = 0; i < 450; i += 1 ) save( `${i}`, [common] );
    save( "rare", [null, "not json", JSON.stringify( {
      camera: "Apple iPhone",
      metadata: [["Flash", "0"], ["GPSLatitude", "37.1234"]],
    } )] );

    const stats = await getPhotoMetadataStats( realm );

    expect( stats ).toMatchObject( { photos: 452, tagCount: 2 } );
    expect( JSON.parse( stats?.tags ?? "" ) ).toEqual( {
      Flash: [451, expect.any( Number )],
      GPSLatitude: [1, expect.any( Number )],
    } );
    expect( JSON.parse( stats?.fields ?? "" ).iso[0] ).toBe( 450 );
    expect( JSON.parse( stats?.makes ?? "" ) ).toEqual( { Canon: 450, Apple: 1 } );
  } );

  it( "logs names without values, once a week", async ( ) => {
    save( "a", [JSON.stringify( {
      camera: "Canon EOS R7",
      metadata: [["GPSLatitude", "37.1234"], ["BodySerialNumber", "SERIAL-9"]],
    } )] );

    await logPhotoMetadataStats( realm );
    await logPhotoMetadataStats( realm );

    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
    const line = JSON.stringify( mockInfoWithExtra.mock.calls[0] );
    expect( line ).toContain( "BodySerialNumber" );
    expect( line ).not.toMatch( /37\.1234|SERIAL-9/ );
  } );

  it( "stops when the database is closed meanwhile", async ( ) => {
    for ( let i = 0; i < 250; i += 1 ) save( `${i}`, ["{}"] );
    const stats = getPhotoMetadataStats( realm );
    realm.close( );
    expect( await stats ).toBeNull( );
  } );
} );
