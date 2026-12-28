import {
  filterUsableTrackedPoints,
  interpolateFromUsablePoints,
  MAX_MATCH_GAP_MS,
  MAX_USABLE_ACCURACY_M,
  usableTrackedPointsAround,
} from "sharedHelpers/interpolateTrackedLocation";
import * as uuid from "uuid";

const HOUR_MS = 60 * 60 * 1000;

// Deterministic, so a failure reproduces
const random = ( ( ) => {
  let seed = 1;
  return ( ) => {
    seed = ( seed * 16807 ) % 2147483647;
    return seed / 2147483647;
  };
} )( );

const accuracies = [null, 0, -1, 5, 30, MAX_USABLE_ACCURACY_M, MAX_USABLE_ACCURACY_M + 1, 500];

describe( "usableTrackedPointsAround", ( ) => {
  beforeEach( ( ) => {
    global.realm.write( ( ) => {
      global.realm.delete( global.realm.objects( "LocationHistoryPoint" ) );
    } );
  } );

  it( "matches interpolating over every usable fix", ( ) => {
    const start = Date.UTC( 2026, 10, 1 );
    global.realm.write( ( ) => {
      for ( let i = 0; i < 300; i += 1 ) {
        // Clustered fixes with gaps longer than the match window between them
        const offset = Math.floor( i / 30 ) * ( MAX_MATCH_GAP_MS + 5 * HOUR_MS )
          + Math.floor( random( ) * HOUR_MS );
        global.realm.create( "LocationHistoryPoint", {
          uuid: uuid.v4( ),
          latitude: random( ) * 180 - 90,
          longitude: random( ) * 360 - 180,
          accuracy: accuracies[Math.floor( random( ) * accuracies.length )],
          recordedAt: new Date( start + offset ),
        } );
      }
    } );
    const all = filterUsableTrackedPoints(
      global.realm.objects( "LocationHistoryPoint" ).sorted( "recordedAt" ),
    );
    const end = all[all.length - 1].recordedAt.getTime( );
    const targets = [
      start - MAX_MATCH_GAP_MS * 2,
      start - 1,
      ...all.slice( 0, 20 ).map( point => point.recordedAt.getTime( ) ),
      end + 1,
      end + MAX_MATCH_GAP_MS * 2,
    ];
    for ( let i = 0; i < 200; i += 1 ) {
      targets.push( start - HOUR_MS + random( ) * ( end - start + 2 * HOUR_MS ) );
    }
    let matched = 0;
    targets.forEach( targetMs => {
      const expected = interpolateFromUsablePoints( all, targetMs );
      if ( expected ) matched += 1;
      expect(
        interpolateFromUsablePoints(
          usableTrackedPointsAround( global.realm, targetMs ),
          targetMs,
        ),
      ).toEqual( expected );
    } );
    // Both matches and misses were compared
    expect( matched ).toBeGreaterThan( 50 );
    expect( matched ).toBeLessThan( targets.length );
  } );

  it( "finds nothing when no fix is usable", ( ) => {
    global.realm.write( ( ) => {
      global.realm.create( "LocationHistoryPoint", {
        uuid: uuid.v4( ),
        latitude: 1,
        longitude: 2,
        accuracy: null,
        recordedAt: new Date( 1000 ),
      } );
    } );
    expect( usableTrackedPointsAround( global.realm, 1000 ) ).toEqual( [] );
  } );
} );
