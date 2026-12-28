import Observation from "realmModels/Observation";
import {
  saveObservationsAndApplyTrackedLocation,
} from "sharedHelpers/applyTrackedLocationToPhotos";

jest.mock( "sharedHelpers/locationHistoryTracker", ( ) => ( {
  drainTrackedLocationFixes: jest.fn( ( ) => Promise.resolve( ) ),
} ) );

jest.mock( "@lodev09/react-native-exify", ( ) => ( { write: jest.fn( ) } ) );

const observedAt = new Date( "2026-11-27T10:00:00" );
const trackedPoint = {
  latitude: 37.5,
  longitude: -122.25,
  accuracy: 8,
  recordedAt: observedAt,
};

// Stands in for Realm: holds what was saved, so the test can read back what an
// observation looked like the moment it was first written.
const makeRealm = ( ) => {
  const saved = {};
  return {
    saved,
    // One usable fix, whichever query asks for it
    objects: ( ) => {
      const query = { filtered: ( ) => query, sorted: ( ) => [trackedPoint], length: 1 };
      return query;
    },
    objectForPrimaryKey: ( _type, uuid ) => saved[uuid]?.live,
    beginTransaction: ( ) => {},
    commitTransaction: ( ) => {},
    cancelTransaction: ( ) => {},
    isInTransaction: false,
    isClosed: false,
  };
};

describe( "saveObservationsAndApplyTrackedLocation", ( ) => {
  let realm;

  beforeEach( ( ) => {
    realm = makeRealm( );
    jest.spyOn( Observation, "saveLocalObservationForUpload" )
      .mockImplementation( async obs => {
        const live = { ...obs, observationPhotos: [] };
        realm.saved[obs.uuid] = { firstSave: { ...obs }, live };
        return live;
      } );
  } );

  afterEach( ( ) => jest.restoreAllMocks( ) );

  it( "saves an observation with its tracked location already set", async ( ) => {
    const result = await saveObservationsAndApplyTrackedLocation( [{
      uuid: "no-gps",
      observed_on_string: "2026-11-27T10:00:00",
    }], realm );

    expect( realm.saved["no-gps"].firstSave ).toEqual( expect.objectContaining( {
      latitude: 37.5,
      longitude: -122.25,
      positional_accuracy: 8,
    } ) );
    expect( result["no-gps"] ).toEqual( expect.objectContaining( {
      latitude: 37.5,
      longitude: -122.25,
    } ) );
  } );

  it( "doesn't write the location a second time", async ( ) => {
    realm.beginTransaction = jest.fn( );
    await saveObservationsAndApplyTrackedLocation( [{
      uuid: "no-gps",
      observed_on_string: "2026-11-27T10:00:00",
    }], realm );

    expect( realm.beginTransaction ).not.toHaveBeenCalled( );
  } );

  // The fix is the only one, so only a time read in the photo's own zone falls
  // within the match window: its clock is 14 hours off the fix's UTC time.
  it( "matches the track in the photo's time zone", async ( ) => {
    const clock = new Date( observedAt.getTime( ) + 14 * 60 * 60 * 1000 )
      .toISOString( ).slice( 0, 19 );
    const obs = {
      uuid: "other-zone",
      observed_on_string: clock,
      observationPhotos: [{
        cameraInfo: JSON.stringify( {
          metadata: [
            ["DateTimeOriginal", clock.replace( "T", " " ).replace( /-/g, ":" )],
            ["OffsetTimeOriginal", "+14:00"],
          ],
        } ),
      }],
    };
    await saveObservationsAndApplyTrackedLocation( [obs], realm );
    expect( realm.saved["other-zone"].firstSave.latitude ).toBe( 37.5 );
  } );

  it( "leaves an observation's own location alone", async ( ) => {
    const result = await saveObservationsAndApplyTrackedLocation( [{
      uuid: "has-gps",
      latitude: 1,
      longitude: 2,
      observed_on_string: "2026-11-27T10:00:00",
    }], realm );

    expect( realm.saved["has-gps"].firstSave ).toEqual( expect.objectContaining( {
      latitude: 1,
      longitude: 2,
    } ) );
    expect( result ).toEqual( {} );
  } );

  it( "saves an observation with no matching tracked point", async ( ) => {
    const result = await saveObservationsAndApplyTrackedLocation( [{
      uuid: "too-old",
      observed_on_string: "2020-01-01T10:00:00",
    }], realm );

    expect( realm.saved["too-old"].firstSave.latitude ).toBeUndefined( );
    expect( result ).toEqual( {} );
  } );
} );
