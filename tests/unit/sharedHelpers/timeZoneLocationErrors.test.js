import fetchPlaceName from "sharedHelpers/fetchPlaceName";
import { interpolateFromUsablePoints } from "sharedHelpers/interpolateTrackedLocation";
import findTimeZoneLocationErrors, {
  fixTimeZoneLocationErrors,
} from "sharedHelpers/timeZoneLocationErrors";
import factory from "tests/factory";

jest.mock( "sharedHelpers/fetchPlaceName", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

const at = ( time, latitude, longitude ) => ( {
  latitude, longitude, accuracy: 12.4, recordedAt: new Date( time ),
} );

// A day moving around New York (UTC-5), then a flight to Los Angeles (UTC-8)
const TRACK = [
  at( "2026-12-20T08:00:00-05:00", 40.0123456, -74.0123456 ),
  at( "2026-12-20T11:00:00-05:00", 40.3123457, -74.1123457 ),
  at( "2026-12-20T15:00:00-05:00", 40.7123458, -74.2123458 ),
  at( "2026-12-20T19:00:00-05:00", 40.9123459, -74.3123459 ),
  at( "2026-12-20T21:00:00-08:00", 34.0123451, -118.0123451 ),
  at( "2026-12-21T09:00:00-08:00", 34.2123452, -118.2123452 ),
];
const CLOCK = "2026-12-20T13:00:00";
const lookUp = ( time, points = TRACK ) => (
  interpolateFromUsablePoints( points, Date.parse( time ) )
);
const CORRECT = lookUp( `${CLOCK}-05:00` );
const WRONG = lookUp( `${CLOCK}-08:00` );

const makeObservation = ( location, { offset = "-05:00", ...overrides } = {} ) => {
  const observation = factory( "LocalObservation", {
    observed_on_string: CLOCK,
    latitude: location.latitude,
    longitude: location.longitude,
    positional_accuracy: location.accuracy,
    privateLatitude: null,
    privateLongitude: null,
    place_guess: "Wrong place",
    _created_at: new Date( "2026-12-22T00:00:00Z" ),
    _synced_at: new Date( "2026-12-22T01:00:00Z" ),
    observationPhotos: [factory( "LocalObservationPhoto", {
      cameraInfo: JSON.stringify( {
        metadata: [
          ["DateTimeOriginal", "2026:12:20 13:00:00"],
          ...( offset
            ? [["OffsetTimeOriginal", offset]]
            : [] ),
        ],
      } ),
    } )],
    ...overrides,
  } );
  global.realm.write( ( ) => global.realm.create( "Observation", observation, "modified" ) );
  return global.realm.objectForPrimaryKey( "Observation", observation.uuid );
};

const find = observation => findTimeZoneLocationErrors( [observation], TRACK );

describe( "timeZoneLocationErrors", ( ) => {
  beforeEach( ( ) => {
    global.realm.write( ( ) => global.realm.delete( global.realm.objects( "Observation" ) ) );
    fetchPlaceName.mockReset( ).mockResolvedValue( "Right place" );
  } );

  it( "finds a location looked up in another zone, and the correct one", async ( ) => {
    const observation = makeObservation( WRONG );
    const { errors, unresolvedUuids } = await find( observation );
    expect( errors ).toEqual( [expect.objectContaining( {
      uuid: observation.uuid,
      to: CORRECT,
    } )] );
    expect( errors[0].distanceMeters ).toBeGreaterThan( 10_000 );
    expect( unresolvedUuids ).toEqual( [] );
  } );

  it( "finds one the server has rounded", async ( ) => {
    const { errors } = await find( makeObservation( {
      latitude: Number( WRONG.latitude.toFixed( 7 ) ),
      longitude: Number( WRONG.longitude.toFixed( 7 ) ),
      accuracy: Math.round( WRONG.accuracy ),
    } ) );
    expect( errors ).toHaveLength( 1 );
  } );

  it( "finds one whose public coordinates are obscured", async ( ) => {
    const { errors } = await find( makeObservation( WRONG, {
      latitude: 41,
      longitude: -75,
      privateLatitude: WRONG.latitude,
      privateLongitude: WRONG.longitude,
    } ) );
    expect( errors ).toHaveLength( 1 );
  } );

  it( "finds one that got the newest fix, read as a time after its import", async ( ) => {
    // Imported at 11:30am in Los Angeles, before the 1pm its photo was read as
    const savedAt = "2026-12-20T14:30:00-05:00";
    const trackAtImport = TRACK.filter( point => point.recordedAt < new Date( savedAt ) );
    const atImport = lookUp( `${CLOCK}-08:00`, trackAtImport );
    expect( atImport.latitude ).toBe( TRACK[1].latitude );
    const { errors } = await find( makeObservation( atImport, {
      _created_at: new Date( savedAt ),
    } ) );
    expect( errors ).toHaveLength( 1 );
  } );

  it( "leaves correct, GPS and hand-placed locations alone", async ( ) => {
    const results = await Promise.all( [
      makeObservation( CORRECT ),
      // A few meters from where the wrong zone would put it
      makeObservation( { ...WRONG, latitude: WRONG.latitude + 0.00003 } ),
      makeObservation( { latitude: 10, longitude: 20, accuracy: 5 } ),
      // The same spot, but with an accuracy tracking never reported
      makeObservation( { ...WRONG, accuracy: 300 } ),
    ].map( find ) );
    results.forEach( result => {
      expect( result ).toEqual( { errors: [], unresolvedUuids: [] } );
    } );
  } );

  it( "reports a tracked location whose photo has no zone as unresolved", async ( ) => {
    const observation = makeObservation( WRONG, { offset: null } );
    expect( await find( observation ) ).toEqual( {
      errors: [],
      unresolvedUuids: [observation.uuid],
    } );
  } );

  it( "corrects the location and place name, and marks it for upload", async ( ) => {
    const observation = makeObservation( WRONG, { needs_sync: false } );
    const { errors } = await find( observation );
    const fixed = await fixTimeZoneLocationErrors( global.realm, errors );
    expect( fixed ).toHaveLength( 1 );
    expect( observation.latitude ).toBeCloseTo( CORRECT.latitude, 9 );
    expect( observation.longitude ).toBeCloseTo( CORRECT.longitude, 9 );
    expect( observation.place_guess ).toBe( "Right place" );
    expect( observation.needsSync( ) ).toBe( true );
    expect( await find( observation ) ).toEqual( { errors: [], unresolvedUuids: [] } );
  } );

  it( "clears the wrong place name when there's no new one", async ( ) => {
    fetchPlaceName.mockRejectedValue( new Error( "no geocoder" ) );
    const observation = makeObservation( WRONG );
    await fixTimeZoneLocationErrors( global.realm, ( await find( observation ) ).errors );
    expect( observation.place_guess ).toBe( "" );
  } );

  it( "looks up the name of a place shared by several observations once", async ( ) => {
    const observations = [makeObservation( WRONG ), makeObservation( WRONG )];
    const { errors } = await findTimeZoneLocationErrors( observations, TRACK );
    const onProgress = jest.fn( );
    await fixTimeZoneLocationErrors( global.realm, errors, onProgress );
    expect( fetchPlaceName ).toHaveBeenCalledTimes( 1 );
    expect( observations.map( ( { place_guess: name } ) => name ) )
      .toEqual( ["Right place", "Right place"] );
    expect( onProgress.mock.calls ).toEqual( [[0], [1]] );
  } );

  it( "leaves an observation moved since it was found", async ( ) => {
    const observation = makeObservation( WRONG );
    const { errors } = await find( observation );
    global.realm.write( ( ) => { observation.latitude = 1; } );
    expect( await fixTimeZoneLocationErrors( global.realm, errors ) ).toEqual( [] );
    expect( observation.latitude ).toBe( 1 );
  } );
} );
