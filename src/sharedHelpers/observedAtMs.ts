interface TimedObservation {
  observed_on_string?: string | null;
  observed_on?: string | null;
  observationPhotos?: ArrayLike<{ cameraInfo?: string | null }> | null;
}

const MINUTE_MS = 60 * 1000;
const DATE_ONLY_LENGTH = "2026-12-20".length;

// One tag out of a photo's saved cameraInfo JSON (see PhotoCameraInfo). Read
// with a regex because every tag of the photo is in there, and lists look this
// up for thousands of photos.
const savedTag = ( cameraInfo: string, tag: string ): string | undefined => (
  cameraInfo.match( new RegExp( `\\["${tag}","([^"]*)"\\]` ) )?.[1]
);

const offsetToMs = ( offset?: string ): number | null => {
  const match = offset?.match( /^([+-])(\d{2}):?(\d{2})$/ );
  if ( !match ) return null;
  const ms = ( Number( match[2] ) * 60 + Number( match[3] ) ) * MINUTE_MS;
  return match[1] === "-"
    ? -ms
    : ms;
};

// A clock time with no zone, as the ms it would be in UTC
const clockTimeToMs = ( clockTime: string ): number => Date.parse(
  clockTime.length === DATE_ONLY_LENGTH
    ? clockTime
    : `${clockTime.replace( " ", "T" )}Z`,
);

const hasZone = ( time: string ) => /\d{2}:\d{2}.*([+-]\d{2}:?\d{2}|Z)$/.test( time );

// The observation's clock time and the UTC offset its photo was taken at, both
// in ms. The offset is null when no photo recorded one, or when the time isn't
// the photo's (the user changed it). The clock time is null when there is no
// time, or it states its own zone.
export const observedClockTime = ( observation: TimedObservation ): {
  clockMs: number | null;
  offsetMs: number | null;
} => {
  const observedOn = observation.observed_on_string ?? observation.observed_on;
  if ( !observedOn || hasZone( observedOn ) ) return { clockMs: null, offsetMs: null };
  const clockMs = clockTimeToMs( observedOn );
  if ( Number.isNaN( clockMs ) ) return { clockMs: null, offsetMs: null };
  const dateOnly = observedOn.length === DATE_ONLY_LENGTH;
  for ( const { cameraInfo } of Array.from( observation.observationPhotos ?? [] ) ) {
    const taken = cameraInfo && savedTag( cameraInfo, "DateTimeOriginal" )
      ?.replace( /^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3" );
    const offsetMs = cameraInfo
      ? offsetToMs( savedTag( cameraInfo, "OffsetTimeOriginal" )
        ?? savedTag( cameraInfo, "OffsetTimeDigitized" ) )
      : null;
    if ( taken && offsetMs !== null ) {
      const takenMs = clockTimeToMs( taken );
      if ( dateOnly && taken.startsWith( observedOn ) ) return { clockMs: takenMs, offsetMs };
      // Within a minute, as picking a time drops its seconds
      if ( Math.abs( takenMs - clockMs ) < MINUTE_MS ) return { clockMs, offsetMs };
    }
  }
  return { clockMs, offsetMs: null };
};

// The moment an observation was made, NaN without a time. observed_on_string
// is the clock time where the photo was taken and carries no zone, so parsing
// it alone reads it in whichever zone the phone is in now: photos imported
// after a flight were matched to the tracked location of hours before or
// after. Falls back to the phone's zone when no photo says which one it was.
const observedAtMs = ( observation: TimedObservation ): number => {
  const { clockMs, offsetMs } = observedClockTime( observation );
  return clockMs !== null && offsetMs !== null
    ? clockMs - offsetMs
    : new Date( observation.observed_on_string ?? observation.observed_on ?? NaN ).getTime( );
};

export default observedAtMs;
