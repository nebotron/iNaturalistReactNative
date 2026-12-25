import type Realm from "realm";
import { getTunable } from "sharedHelpers/tunableParams";

// Interpolation phase for tracked-location geotagging.
//
// The location history tracker stores every raw GPS fix it receives (no
// thinning at capture time), so the responsibility for discarding unreliable
// fixes lives here, when we interpolate a location for a given timestamp.

// Photo location and tracked location are considered comparable only if
// they're within this many milliseconds of each other
export const MAX_MATCH_GAP_MS = getTunable( "locationMatchMaxGapHours" ) * 60 * 60 * 1000;

// A fix whose reported accuracy radius (in meters) is worse than this is
// treated as unreliable and filtered out before interpolating, so a noisy
// outlier can't drag an interpolated location off course. With no usable fix
// there's no match.
export const MAX_USABLE_ACCURACY_M = getTunable( "locationHistoryMaxAccuracyM" );

export interface TrackedPoint {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  recordedAt: Date;
}

interface InterpolatedLocation {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

const toLocation = ( point: TrackedPoint ): InterpolatedLocation => ( {
  latitude: point.latitude,
  longitude: point.longitude,
  accuracy: point.accuracy ?? null,
} );

const hasUsableAccuracy = ( point: TrackedPoint ): boolean => (
  typeof point.accuracy === "number"
  && point.accuracy > 0
  && point.accuracy <= MAX_USABLE_ACCURACY_M
);

// Finds the first index whose recordedAt is >= targetMs (or points.length if none)
const upperBound = ( points: ArrayLike<TrackedPoint>, targetMs: number ): number => {
  let lo = 0;
  let hi = points.length;
  while ( lo < hi ) {
    const mid = Math.floor( ( lo + hi ) / 2 );
    if ( points[mid].recordedAt.getTime() < targetMs ) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
};

// Drops unreliable fixes once, up front. Callers interpolating for many
// timestamps against the same point set (e.g. one per observation) should
// filter once with this and reuse the result via interpolateFromUsablePoints,
// rather than re-filtering the full point set on every call.
export const filterUsableTrackedPoints = (
  rawPoints: ArrayLike<TrackedPoint>,
): TrackedPoint[] => Array.from( rawPoints ).filter( hasUsableAccuracy );

// The stored fixes filterUsableTrackedPoints would keep, as a Realm query:
// counted or searched there without reading any of them into JS. A null or
// non-positive accuracy fails the comparison, as in hasUsableAccuracy.
export const usableTrackedPoints = <T extends TrackedPoint>( points: Realm.Results<T> ) => points
  .filtered( "accuracy > 0 AND accuracy <= $0", MAX_USABLE_ACCURACY_M );

export const usableTrackedPointsQuery = ( realm: Realm ) => usableTrackedPoints(
  realm.objects<TrackedPoint>( "LocationHistoryPoint" ),
);

// The only usable fixes interpolateFromUsablePoints reads for targetMs -- the
// last one before it and the first at or after it -- found by Realm, so the
// result is the one interpolating over every fix gives. Reading every fix
// into JS instead (~17,000 of them, Dec 2) was on every save that filled in a
// tracked location, and showed in the CPU profiles along with its GC.
export const usableTrackedPointsAround = (
  realm: Realm,
  targetMs: number,
): TrackedPoint[] => {
  const usable = usableTrackedPointsQuery( realm );
  const at = new Date( targetMs );
  const before = usable.filtered( "recordedAt < $0", at ).sorted( "recordedAt", true );
  const after = usable.filtered( "recordedAt >= $0", at ).sorted( "recordedAt" );
  return [before[0], after[0]].filter( ( point ): point is TrackedPoint => !!point );
};

// Linearly interpolates between the two tracked points bracketing targetMs,
// falling back to the single closest point when targetMs is outside the
// tracked range entirely. `points` must already be accuracy-filtered (see
// filterUsableTrackedPoints) and sorted by recordedAt.
export const interpolateFromUsablePoints = (
  points: ArrayLike<TrackedPoint>,
  targetMs: number,
): InterpolatedLocation | null => {
  if ( points.length === 0 ) return null;

  const idx = upperBound( points, targetMs );
  const next = idx < points.length
    ? points[idx]
    : null;
  const prev = idx > 0
    ? points[idx - 1]
    : null;

  if ( !prev && !next ) return null;

  if ( !prev ) {
    const gap = ( next as TrackedPoint ).recordedAt.getTime() - targetMs;
    return gap <= MAX_MATCH_GAP_MS
      ? toLocation( next as TrackedPoint )
      : null;
  }

  if ( !next ) {
    const gap = targetMs - prev.recordedAt.getTime();
    return gap <= MAX_MATCH_GAP_MS
      ? toLocation( prev )
      : null;
  }

  const prevMs = prev.recordedAt.getTime();
  const nextMs = next.recordedAt.getTime();
  if ( prevMs === targetMs ) return toLocation( prev );

  const minGap = Math.min( targetMs - prevMs, nextMs - targetMs );
  if ( minGap > MAX_MATCH_GAP_MS ) return null;

  const weight = ( targetMs - prevMs ) / ( nextMs - prevMs );
  return {
    latitude: prev.latitude + weight * ( next.latitude - prev.latitude ),
    longitude: prev.longitude + weight * ( next.longitude - prev.longitude ),
    accuracy: Math.max( prev.accuracy ?? 0, next.accuracy ?? 0 ) || null,
  };
};

// Convenience one-shot wrapper for callers interpolating a single timestamp.
// Prefer filterUsableTrackedPoints + interpolateFromUsablePoints when calling
// repeatedly against the same point set.
export const findInterpolatedLocation = (
  rawPoints: ArrayLike<TrackedPoint>,
  targetMs: number,
): InterpolatedLocation | null => interpolateFromUsablePoints(
  filterUsableTrackedPoints( rawPoints ),
  targetMs,
);

export default findInterpolatedLocation;
