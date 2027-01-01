import { AppState } from "react-native";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import {
  packStoredCameraInfo, parseCameraInfo, savedTag, stringifyCameraInfo,
} from "sharedHelpers/storedCameraInfo";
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

const info = {
  camera: "Canon EOS R7",
  aperture: "f/5.6",
  metadata: [
    ["ApertureValue", "5"],
    ["DateTimeOriginal", "2026:12:20 09:30:00"],
    ["LensSpecification", "100, 500, 4.5, 7.1"],
    ["OffsetTimeOriginal", "-08:00"],
    ["SomeNewTag", "a = \"b\"\nc: ü"],
    ["SubsecTimeOriginal", "42"],
  ],
};

describe( "storedCameraInfo", ( ) => {
  it( "gives back every tag it packs, in less space", ( ) => {
    const stored = stringifyCameraInfo( info );
    expect( stored ).not.toContain( "ApertureValue" );
    expect( stored.length ).toBeLessThan( JSON.stringify( info ).length * 0.7 );
    expect( parseCameraInfo( stored ) ).toEqual( info );
    expect( parseCameraInfo( JSON.stringify( info ) ) ).toEqual( info );
  } );

  // Saved photos are read by these codes, so they can never change
  it( "keeps each tag's code", ( ) => {
    const metadata = [
      ["ApertureValue", "1"], ["Flash", "2"], ["GPSLatitude", "3"], ["SubsecTimeOriginal", "4"],
    ];
    expect( stringifyCameraInfo( { iso: "100", metadata } ) )
      .toBe( "{\"iso\":\"100\",\"tags\":\"A1~Z2~n3~^4\"}" );
  } );

  it( "leaves what it can't pack exactly as it was", ( ) => {
    [[["Software", "a~b"]], [["Odd=Name", "1"]], []].forEach( metadata => {
      const unpackable = { camera: "X", metadata };
      expect( stringifyCameraInfo( unpackable ) ).toBe( JSON.stringify( unpackable ) );
    } );
    expect( stringifyCameraInfo( { camera: "X" } ) ).toBe( "{\"camera\":\"X\"}" );
  } );

  it( "finds one tag in either form", ( ) => {
    [stringifyCameraInfo( info ), JSON.stringify( info )].forEach( stored => {
      expect( savedTag( stored, "ApertureValue" ) ).toBe( "5" );
      expect( savedTag( stored, "DateTimeOriginal" ) ).toBe( "2026:12:20 09:30:00" );
      expect( savedTag( stored, "OffsetTimeOriginal" ) ).toBe( "-08:00" );
      expect( savedTag( stored, "SubsecTimeOriginal" ) ).toBe( "42" );
      expect( savedTag( stored, "OffsetTimeDigitized" ) ).toBeUndefined( );
    } );
  } );

  describe( "packStoredCameraInfo", ( ) => {
    const cameraInfoOf = uuid => realm( ).objectForPrimaryKey( "Observation", uuid )
      .observationPhotos.map( obsPhoto => obsPhoto.cameraInfo );

    beforeEach( ( ) => {
      safeRealmWrite( realm( ), ( ) => {
        realm( ).deleteAll( );
        for ( let i = 0; i < 450; i += 1 ) {
          realm( ).create( "Observation", {
            uuid: `obs-${i}`,
            observationPhotos: [
              { uuid: `${i}-a`, cameraInfo: JSON.stringify( info ) },
              { uuid: `${i}-b` },
            ],
          } );
        }
      }, "storedCameraInfo test" );
    } );

    afterEach( ( ) => { AppState.currentState = "active"; } );

    it( "packs every saved photo while the app is in the background", async ( ) => {
      AppState.currentState = "background";
      await packStoredCameraInfo( realm( ) );
      for ( let i = 0; i < 450; i += 1 ) {
        const [packed, none] = cameraInfoOf( `obs-${i}` );
        expect( packed ).toBe( stringifyCameraInfo( info ) );
        expect( none ).toBeNull( );
      }
    } );

    it( "leaves photos alone while the app is open", async ( ) => {
      AppState.currentState = "active";
      await packStoredCameraInfo( realm( ) );
      expect( cameraInfoOf( "obs-0" )[0] ).toBe( JSON.stringify( info ) );
    } );
  } );
} );
