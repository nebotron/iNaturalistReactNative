import type Realm from "realm";
import type { RealmObservation } from "realmModels/types";
import applyTrackedLocationToObservation, {
  beginLocationWriteBatch,
  endLocationWriteBatch,
} from "sharedHelpers/applyTrackedLocationToPhotos";
import fetchPlaceName from "sharedHelpers/fetchPlaceName";
import distanceInMeters from "sharedHelpers/geoDistance";
import type { TrackedPoint } from "sharedHelpers/interpolateTrackedLocation";
import {
  interpolateFromUsablePoints,
  MAX_MATCH_GAP_MS,
} from "sharedHelpers/interpolateTrackedLocation";
import { log } from "sharedHelpers/logger";
import { observedClockTime } from "sharedHelpers/observedAtMs";
import { sleep } from "sharedHelpers/util";

const logger = log.extend( "timeZoneLocationErrors" );

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
// Every UTC offset in use, which are all whole quarter hours
const MIN_OFFSET_MS = -12 * HOUR_MS;
const MAX_OFFSET_MS = 14 * HOUR_MS;
const OFFSET_STEP_MS = 15 * MINUTE_MS;
// Corrections shorter than this aren't worth changing an observation for
const MIN_CORRECTION_M = 25;
// About 0.1 m: a filled-in location is a copy of the interpolated one, so this
// only allows for the server's rounding
const SAME_COORDINATE_DEGREES = 1e-6;
// The server keeps accuracy as whole meters
const SAME_ACCURACY_M = 1;
// How many of the last fixes before a save might have been the newest one
// when its location was filled in
const LAST_FIXES = 3;
// Decimal places of a coordinate that places sharing a name agree on, ~100 m
const PLACE_NAME_DECIMALS = 3;
// Observations checked between chances for the UI to run
const CHUNK_SIZE = 10;

export interface PlacedLocation {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
}

export interface TimeZoneLocationError {
  uuid: string;
  from: PlacedLocation;
  to: PlacedLocation;
  distanceMeters: number;
}

export interface TimeZoneLocationErrors {
  errors: TimeZoneLocationError[];
  // Filled in from tracked location, but the right one can't be worked out: no
  // photo recorded a time zone, or tracking has nothing at the right time
  unresolvedUuids: string[];
}

// An obscured observation's public coordinates are randomized once it's synced
const placedLocation = ( observation: RealmObservation ): PlacedLocation | null => {
  const latitude = observation.privateLatitude ?? observation.latitude;
  const longitude = observation.privateLongitude ?? observation.longitude;
  return latitude == null || longitude == null
    ? null
    : { latitude, longitude, accuracy: observation.positional_accuracy };
};

const isSamePlace = ( a: PlacedLocation, b: PlacedLocation ) => (
  Math.abs( a.latitude - b.latitude ) <= SAME_COORDINATE_DEGREES
  && Math.abs( a.longitude - b.longitude ) <= SAME_COORDINATE_DEGREES
);

const isCopyOf = ( placed: PlacedLocation, tracked: PlacedLocation | null ) => (
  !!tracked
  && isSamePlace( placed, tracked )
  && ( placed.accuracy == null
    || Math.abs( placed.accuracy - ( tracked.accuracy ?? 0 ) ) <= SAME_ACCURACY_M )
);

// Whether a location was filled in from the track, by reading clockMs in any
// time zone. Interpolated coordinates carry far more digits than two places
// share by chance, so a location from GPS or placed by hand doesn't match.
const wasFilledIn = (
  placed: PlacedLocation,
  clockMs: number,
  savedAtMs: number,
  points: TrackedPoint[],
): boolean => {
  for ( let offset = MIN_OFFSET_MS; offset <= MAX_OFFSET_MS; offset += OFFSET_STEP_MS ) {
    if ( isCopyOf( placed, interpolateFromUsablePoints( points, clockMs - offset ) ) ) return true;
  }
  // Read as a time later than the save itself (a photo imported after flying
  // west), it got the newest fix there was, which later ones now follow.
  const latestMs = clockMs - MIN_OFFSET_MS;
  let end = points.length;
  while ( end > 0 && points[end - 1].recordedAt.getTime( ) > savedAtMs ) end -= 1;
  return points.slice( Math.max( 0, end - LAST_FIXES ), end ).some( point => {
    const pointMs = point.recordedAt.getTime( );
    return pointMs <= latestMs
      && pointMs >= clockMs - MAX_OFFSET_MS - MAX_MATCH_GAP_MS
      && isCopyOf( placed, point );
  } );
};

// Finds the observations whose tracked location was looked up in the wrong time
// zone, which is how every one was before observedAtMs. usablePoints is as
// interpolateFromUsablePoints takes it.
const findTimeZoneLocationErrors = async (
  observations: ArrayLike<RealmObservation & { isValid: ( ) => boolean }>,
  usablePoints: TrackedPoint[],
): Promise<TimeZoneLocationErrors> => {
  // Out of Realm, as each one is read many times
  const points = usablePoints.map( ( {
    latitude, longitude, accuracy, recordedAt,
  } ) => ( {
    latitude, longitude, accuracy, recordedAt,
  } ) );
  const result: TimeZoneLocationErrors = { errors: [], unresolvedUuids: [] };
  // A copy, as a live collection changes between chunks
  const toCheck = Array.from( observations );
  for ( let i = 0; i < toCheck.length; i += 1 ) {
    // eslint-disable-next-line no-await-in-loop
    if ( i % CHUNK_SIZE === 0 ) await sleep( 0 );
    const observation = toCheck[i];
    const placed = observation.isValid( )
      ? placedLocation( observation )
      : null;
    const { clockMs, offsetMs } = placed
      ? observedClockTime( observation )
      : { clockMs: null, offsetMs: null };
    if ( placed && clockMs !== null ) {
      const to = offsetMs === null
        ? null
        : interpolateFromUsablePoints( points, clockMs - offsetMs );
      const distanceMeters = to && distanceInMeters(
        placed.latitude,
        placed.longitude,
        to.latitude,
        to.longitude,
      );
      const isCorrect = distanceMeters !== null && distanceMeters < MIN_CORRECTION_M;
      const savedAtMs = observation._created_at?.getTime( ) ?? Infinity;
      if ( !isCorrect && wasFilledIn( placed, clockMs, savedAtMs, points ) ) {
        const { uuid } = observation;
        if ( to && distanceMeters !== null ) {
          result.errors.push( {
            uuid, from: placed, to, distanceMeters,
          } );
        } else {
          result.unresolvedUuids.push( uuid );
        }
      }
    }
  }
  return result;
};

// Moves observations to their corrected location, along with their photos in
// the Photos library, and returns the ones moved. One that was moved since the
// errors were found is left where it is.
export const fixTimeZoneLocationErrors = async (
  realm: Realm,
  errors: TimeZoneLocationError[],
  onProgress?: ( done: number ) => void,
): Promise<RealmObservation[]> => {
  const fixed: RealmObservation[] = [];
  // Photos come in runs at one spot, and once iOS starts limiting how often it
  // answers, each lookup takes seconds
  const placeNames = new Map<string, string>( );
  // One iOS confirmation for all the photos
  beginLocationWriteBatch( );
  try {
    for ( const [index, { uuid, from, to }] of errors.entries( ) ) {
      onProgress?.( index );
      try {
        const spot = [to.latitude, to.longitude]
          .map( degrees => degrees.toFixed( PLACE_NAME_DECIMALS ) )
          .join( );
        // Blank when there's no name to be had: the old one names the wrong
        // place. One at a time, as iOS limits how often it answers.
        const placeGuess = placeNames.get( spot )
          // eslint-disable-next-line no-await-in-loop
          ?? await fetchPlaceName( to.latitude, to.longitude ).catch( ( ) => null )
          ?? "";
        if ( placeGuess ) placeNames.set( spot, placeGuess );
        const observation = realm.objectForPrimaryKey<RealmObservation>( "Observation", uuid );
        const current = observation && placedLocation( observation );
        if ( observation && current && isSamePlace( current, from ) ) {
          // eslint-disable-next-line no-await-in-loop
          await applyTrackedLocationToObservation(
            realm,
            observation,
            { ...to, placeGuess },
            from,
          );
          fixed.push( observation );
        }
      } catch ( error ) {
        logger.error( `Failed to correct the location of ${uuid}`, error );
      }
    }
  } finally {
    await endLocationWriteBatch( );
  }
  logger.info( `time_zone_locations fixed=${fixed.length} of=${errors.length}` );
  return fixed;
};

export default findTimeZoneLocationErrors;
