import { onlineManager } from "@tanstack/react-query";
import type { ErrorWithResponse } from "api/error";
import { searchObservations } from "api/observations";
import i18n from "i18next";
import { distanceInKm, EARTH_RADIUS_KM } from "sharedHelpers/geoDistance";
import { preferCachedResponse, wasServedFromCache } from "sharedHelpers/httpCache";
import { log } from "sharedHelpers/logger";
import { HABITATS_AVAILABLE } from "sharedHelpers/speciesHabitats";
import { useAuthenticatedQuery } from "sharedHooks";
import type { HotspotSettings } from "stores/createLayoutSlice";
import { DEFAULT_HOTSPOT_SETTINGS } from "stores/createLayoutSlice";

import type { NearbyPlace, NearbyPlaces } from "../nearbyPlaces";
import fetchNearbyPlaces from "../nearbyPlaces";
import type { Prediction, Predictor } from "../predictedSpecies";
import { makePredictor } from "../predictedSpecies";
import rollUpToSpecies from "../rollUpToSpecies";

export interface RoutePoint {
  latitude: number;
  longitude: number;
}

export interface HotspotSpecies {
  id?: number;
  name: string;
  preferred_common_name?: string;
  iconic_taxon_name?: string;
  // 0 if it's predicted rather than recorded
  count: number;
}

export interface HotspotObservation {
  uuid: string;
  latitude: number;
  longitude: number;
}

export interface Circle { lat: number; lng: number; radiusKm: number }

export interface Hotspot {
  id: string;
  centerLatitude: number;
  centerLongitude: number;
  // Smallest circle containing every observation in the cluster
  area: Circle;
  observationCount: number;
  detourMinutes: number;
  speciesCount: number;
  // Those recorded, then predicted if there are too few and predictions helped
  // rank it
  topSpecies: HotspotSpecies[];
  observations: HotspotObservation[];
  // Nobody has recorded anything here, whatever was searched for
  isUnrecorded?: boolean;
  // The predicted species that did the most for its rank, if any did much
  predictedSpecies?: HotspotSpecies[];
}

// Why the search has less than the settings ask for
export type HotspotNotice = "no_prediction" | "prediction_failed";

const logger = log.extend( "useRouteHotspots" );

const OSRM_BASE = "https://router.project-osrm.org/route/v1/driving";
const OSRM_TABLE_BASE = "https://router.project-osrm.org/table/v1/driving";
// Hotspot settings ride along in filterParams but aren't iNaturalist API params
const HOTSPOT_PARAM_KEYS = Object.keys( DEFAULT_HOTSPOT_SETTINGS );
// The route decides where hotspots are looked for, not the Explore search
const NON_OBSERVATION_PARAM_KEYS = [
  "swlat", "swlng", "nelat", "nelng", "lat", "lng", "radius", "place_id",
  "per_page", "page",
  ...HOTSPOT_PARAM_KEYS,
];

// API params for the observations hotspots are made from, wherever they are
export const hotspotObservationParams = ( filterParams: Record<string, unknown> ) => ( {
  verifiable: true,
  ...Object.fromEntries(
    Object.entries( filterParams )
      .filter( ( [key] ) => !NON_OBSERVATION_PARAM_KEYS.includes( key ) ),
  ),
} );

// Waypoints as OSRM takes them, rounded to about a metre so the same places
// make the same request
const osrmCoords = ( points: RoutePoint[] ) => points
  .map( w => `${w.longitude.toFixed( 5 )},${w.latitude.toFixed( 5 )}` )
  .join( ";" );

interface OSRMRoute {
  coords: RoutePoint[];
  durationSec: number;
}

// Options for a one-off request, answered with any response in the HTTP cache,
// so retracing a route is instant and works offline
const cacheFirst = ( ) => ( {
  signal: preferCachedResponse( new AbortController( ).signal ),
} );

export async function fetchOSRMRoute(
  waypoints: RoutePoint[],
  { signal }: { signal: AbortSignal } = cacheFirst( ),
): Promise<OSRMRoute> {
  const wStr = osrmCoords( waypoints );
  const url = `${OSRM_BASE}/${wStr}?overview=full&geometries=geojson`;
  const response = await fetch( url, { signal } );
  if ( !response.ok ) {
    throw new Error( `Routing service error: ${response.status}` );
  }
  const data = await response.json();
  if ( !data.routes?.length ) {
    throw new Error( "No route found between these locations" );
  }
  const coords: [number, number][] = data.routes[0].geometry.coordinates;
  return {
    coords: coords.map( ( [lng, lat] ) => ( { latitude: lat, longitude: lng } ) ),
    durationSec: data.routes[0].duration as number,
  };
}

interface DurationMatrix {
  durations: number[][];
  // The nearest point on a road to each point
  onRoads: ( RoutePoint | null )[];
}

// Driving times in seconds between every pair of points, Infinity where unroutable
async function fetchOSRMDurationMatrix(
  points: RoutePoint[],
  signal: AbortSignal,
): Promise<DurationMatrix> {
  const wStr = osrmCoords( points );
  const response = await fetch(
    `${OSRM_TABLE_BASE}/${wStr}?annotations=duration`,
    { signal },
  );
  if ( !response.ok ) {
    throw new Error( `Routing service error: ${response.status}` );
  }
  const data = await response.json();
  if ( !data.durations ) throw new Error( "No travel times found between these locations" );
  const { durations } = data;
  return {
    durations: durations.map( row => row.map( d => d ?? Infinity ) ),
    onRoads: points.map( ( _, i ) => {
      const location: [number, number] | undefined = data.destinations?.[i]?.location;
      return location
        ? { latitude: location[1], longitude: location[0] }
        : null;
    } ),
  };
}

// Extra distance (km) incurred by visiting `candidate` between stops[idx] and stops[idx + 1]
function insertionCostKm( stops: RoutePoint[], idx: number, candidate: RoutePoint ): number {
  const a = stops[idx];
  const b = stops[idx + 1];
  const direct = distanceInKm( a.latitude, a.longitude, b.latitude, b.longitude );
  const viaCost = distanceInKm( a.latitude, a.longitude, candidate.latitude, candidate.longitude )
    + distanceInKm( candidate.latitude, candidate.longitude, b.latitude, b.longitude );
  return viaCost - direct;
}

// Finds the cheapest place to insert `candidate` into an ordered list of stops,
// returning the index it should be spliced in at.
export function findBestInsertion( stops: RoutePoint[], candidate: RoutePoint ): number {
  let bestIdx = stops.length;
  let bestCost = Infinity;
  for ( let i = 0; i < stops.length - 1; i += 1 ) {
    const cost = insertionCostKm( stops, i, candidate );
    if ( cost < bestCost ) {
      bestCost = cost;
      bestIdx = i + 1;
    }
  }
  return bestIdx;
}

// The public OSRM server rejects table requests with more than 100 coordinates
const OSRM_TABLE_MAX_COORDS = 100;

// How many clusters get a driving time. On five US routes, the best 28 by
// estimated detour were enough for the same top 10 as checking every cluster.
const MAX_DETOUR_CANDIDATES = 40;

// Seconds of driving each candidate adds to the route through `stops` when inserted
// where findBestInsertion puts it (the same place adding it to the route does).
// Infinity where unroutable. With each, the point on a road it's driven to.
async function fetchDetours(
  stops: RoutePoint[],
  candidates: RoutePoint[],
  signal: AbortSignal,
): Promise<{ detourSec: number; onRoad: RoutePoint | null }[]> {
  const chunkSize = Math.max( 1, OSRM_TABLE_MAX_COORDS - stops.length );
  const chunks: RoutePoint[][] = [];
  for ( let i = 0; i < candidates.length; i += chunkSize ) {
    chunks.push( candidates.slice( i, i + chunkSize ) );
  }
  const results = await Promise.allSettled(
    chunks.map( chunk => fetchOSRMDurationMatrix( [...stops, ...chunk], signal ) ),
  );
  if ( chunks.length > 0 && results.every( r => r.status === "rejected" ) ) {
    throw ( results[0] as PromiseRejectedResult ).reason;
  }
  return results.flatMap( ( result, chunkIdx ) => chunks[chunkIdx].map( ( candidate, j ) => {
    if ( result.status === "rejected" ) return { detourSec: Infinity, onRoad: null };
    const { durations, onRoads } = result.value;
    const p = stops.length + j;
    const insertIdx = findBestInsertion( stops, candidate );
    const a = insertIdx - 1;
    const b = insertIdx;
    return {
      detourSec: durations[a][p] + durations[p][b] - durations[a][b],
      onRoad: onRoads[p],
    };
  } ) );
}

// Km per degree of latitude/longitude, used to pad the bbox by a fixed distance
const KM_PER_DEG_LAT = ( EARTH_RADIUS_KM * Math.PI ) / 180;

// Route points closer together than this are skipped when estimating detours, since
// OSRM returns one every few metres on curves
const ROUTE_THINNING_KM = 0.5;

function thinRoute( coords: RoutePoint[], spacingKm = ROUTE_THINNING_KM ): RoutePoint[] {
  const thinned: RoutePoint[] = [];
  coords.forEach( ( p, i ) => {
    const prev = thinned[thinned.length - 1];
    if (
      !prev
      || i === coords.length - 1
      || distanceInKm( prev.latitude, prev.longitude, p.latitude, p.longitude )
        >= spacingKm
    ) thinned.push( p );
  } );
  return thinned;
}

// Straight-line distance from a point to the nearest part of the route, on a flat
// projection around the point
function distanceToRouteKm( route: RoutePoint[], lat: number, lng: number ): number {
  const kmPerDegLng = KM_PER_DEG_LAT * Math.cos( ( lat * Math.PI ) / 180 );
  let nearest = Infinity;
  let ax = 0;
  let ay = 0;
  route.forEach( ( { latitude, longitude }, i ) => {
    const bx = ( longitude - lng ) * kmPerDegLng;
    const by = ( latitude - lat ) * KM_PER_DEG_LAT;
    if ( i === 0 ) {
      ax = bx;
      ay = by;
    }
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    // How far along the segment its closest point to the origin is, 0 to 1
    const t = lengthSq > 0
      ? Math.min( 1, Math.max( 0, -( ax * dx + ay * dy ) / lengthSq ) )
      : 0;
    nearest = Math.min( nearest, Math.hypot( ax + t * dx, ay + t * dy ) );
    ax = bx;
    ay = by;
  } );
  return nearest;
}

// For estimating a detour's driving time from its straight-line distance
const ESTIMATED_DETOUR_KM_PER_MIN = 1;

function routeBbox( coords: RoutePoint[], paddingKm: number ) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for ( const { latitude, longitude } of coords ) {
    if ( latitude < minLat ) minLat = latitude;
    if ( latitude > maxLat ) maxLat = latitude;
    if ( longitude < minLng ) minLng = longitude;
    if ( longitude > maxLng ) maxLng = longitude;
  }
  const latPaddingDeg = paddingKm / KM_PER_DEG_LAT;
  const midLat = ( minLat + maxLat ) / 2;
  const lngPaddingDeg = paddingKm / ( KM_PER_DEG_LAT * Math.cos( ( midLat * Math.PI ) / 180 ) );
  // The padding setting has no upper bound, and near a pole the longitude
  // padding grows without limit, so the box is clamped to coordinates
  // iNaturalist accepts (it answers 422 past ±90 / ±180)
  const clamp = ( v: number, limit: number ) => Math.min( limit, Math.max( -limit, v ) );
  return {
    swlat: clamp( minLat - latPaddingDeg, 90 ),
    swlng: clamp( minLng - lngPaddingDeg, 180 ),
    nelat: clamp( maxLat + latPaddingDeg, 90 ),
    nelng: clamp( maxLng + lngPaddingDeg, 180 ),
  };
}

// Bbox edges are rounded outward to 0.01° (about 1 km), so a slightly different
// route asks iNaturalist the same question and is answered from the cache below
function roundBboxOutward( bbox: ReturnType<typeof routeBbox> ) {
  const round = ( v: number, fn: ( x: number ) => number ) => Number(
    ( fn( v * 100 ) / 100 ).toFixed( 2 ),
  );
  return {
    swlat: round( bbox.swlat, Math.floor ),
    swlng: round( bbox.swlng, Math.floor ),
    nelat: round( bbox.nelat, Math.ceil ),
    nelng: round( bbox.nelng, Math.ceil ),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getObsCoords( obs: any ): { lat: number; lng: number } | null {
  const coords = obs?.geojson?.coordinates;
  if ( Array.isArray( coords ) && coords.length >= 2 ) {
    return { lat: coords[1], lng: coords[0] };
  }
  return null;
}

interface LatLng { lat: number; lng: number }

// Farthest-first k-means: runs for up to maxIter iterations, returns centroids and member indices
function runKMeans(
  points: LatLng[],
  k: number,
  maxIter = 20,
): { centroid: LatLng; memberIndices: number[] }[] {
  const n = points.length;
  const effectiveK = Math.min( k, n );
  if ( effectiveK <= 0 ) return [];

  // Farthest-first initialisation (deterministic)
  const seedIndices: number[] = [0];
  while ( seedIndices.length < effectiveK ) {
    let bestIdx = -1;
    let bestDist = -1;
    for ( let i = 0; i < n; i += 1 ) {
      if ( !seedIndices.includes( i ) ) {
        let minD = Infinity;
        for ( const si of seedIndices ) {
          const d = distanceInKm( points[i].lat, points[i].lng, points[si].lat, points[si].lng );
          if ( d < minD ) minD = d;
        }
        if ( minD > bestDist ) { bestDist = minD; bestIdx = i; }
      }
    }
    if ( bestIdx < 0 ) break;
    seedIndices.push( bestIdx );
  }

  let centroids: LatLng[] = seedIndices.map( i => ( { ...points[i] } ) );
  let assignments = new Array<number>( n ).fill( 0 );

  for ( let iter = 0; iter < maxIter; iter += 1 ) {
    const currentCentroids = centroids;
    const newAssign = points.map( p => {
      let minD = Infinity;
      let best = 0;
      for ( let c = 0; c < currentCentroids.length; c += 1 ) {
        const d = distanceInKm( p.lat, p.lng, currentCentroids[c].lat, currentCentroids[c].lng );
        if ( d < minD ) { minD = d; best = c; }
      }
      return best;
    } );

    const prevAssignments = assignments;
    if ( iter > 0 && !newAssign.some( ( a, i ) => a !== prevAssignments[i] ) ) break;
    assignments = newAssign;

    const sums = currentCentroids.map( () => ( { lat: 0, lng: 0, n: 0 } ) );
    for ( let i = 0; i < n; i += 1 ) {
      const c = assignments[i];
      sums[c].lat += points[i].lat;
      sums[c].lng += points[i].lng;
      sums[c].n += 1;
    }
    centroids = sums.map( ( s, ci ) => ( s.n > 0
      ? { lat: s.lat / s.n, lng: s.lng / s.n }
      : currentCentroids[ci] ) );
  }

  const groups: { centroid: LatLng; memberIndices: number[] }[] = centroids.map( c => ( {
    centroid: c,
    memberIndices: [],
  } ) );
  for ( let i = 0; i < n; i += 1 ) groups[assignments[i]].memberIndices.push( i );
  return groups.filter( g => g.memberIndices.length > 0 );
}

// Recursively split a group of points until every cluster fits within maxRadiusKm
function splitToRadiusConstraint(
  points: LatLng[],
  maxRadiusKm: number,
): { centroid: LatLng; memberIndices: number[] }[] {
  if ( points.length === 0 ) return [];

  const [cluster] = runKMeans( points, 1 );
  if ( !cluster ) return [];
  const { centroid } = cluster;

  const exceedsRadius = points.some(
    p => distanceInKm( p.lat, p.lng, centroid.lat, centroid.lng ) > maxRadiusKm,
  );
  if ( !exceedsRadius || points.length <= 1 ) return [cluster];

  // Split into two, then recurse on each half
  const halves = runKMeans( points, 2 );
  return halves.flatMap( half => {
    const subPoints = half.memberIndices.map( i => points[i] );
    const subClusters = splitToRadiusConstraint( subPoints, maxRadiusKm );
    return subClusters.map( sc => ( {
      centroid: sc.centroid,
      memberIndices: sc.memberIndices.map( i => half.memberIndices[i] ),
    } ) );
  } );
}

// Smallest circle containing all points (Welzl's incremental algorithm), on a
// local flat projection, which is accurate at hotspot scale
function enclosingCircle( points: LatLng[] ): Circle {
  const lat0 = points[0].lat;
  const kmPerDegLat = ( Math.PI * EARTH_RADIUS_KM ) / 180;
  const kmPerDegLng = kmPerDegLat * Math.cos( ( lat0 * Math.PI ) / 180 );
  const pts = points.map( p => ( { x: p.lng * kmPerDegLng, y: p.lat * kmPerDegLat } ) );
  interface C { x: number; y: number; r: number }
  const contains = ( c: C, p: { x: number; y: number } ) => (
    Math.hypot( p.x - c.x, p.y - c.y ) <= c.r * ( 1 + 1e-9 ) + 1e-9
  );
  const fromTwo = ( a: typeof pts[0], b: typeof pts[0] ): C => ( {
    x: ( a.x + b.x ) / 2,
    y: ( a.y + b.y ) / 2,
    r: Math.hypot( a.x - b.x, a.y - b.y ) / 2,
  } );
  const fromThree = ( a: typeof pts[0], b: typeof pts[0], c: typeof pts[0] ): C => {
    const d = 2 * ( a.x * ( b.y - c.y ) + b.x * ( c.y - a.y ) + c.x * ( a.y - b.y ) );
    // Collinear: the two farthest-apart points define the circle
    if ( d === 0 ) {
      return [fromTwo( a, b ), fromTwo( a, c ), fromTwo( b, c )]
        .reduce( ( m, cand ) => ( cand.r > m.r
          ? cand
          : m ) );
    }
    const a2 = a.x * a.x + a.y * a.y;
    const b2 = b.x * b.x + b.y * b.y;
    const c2 = c.x * c.x + c.y * c.y;
    const x = ( a2 * ( b.y - c.y ) + b2 * ( c.y - a.y ) + c2 * ( a.y - b.y ) ) / d;
    const y = ( a2 * ( c.x - b.x ) + b2 * ( a.x - c.x ) + c2 * ( b.x - a.x ) ) / d;
    return { x, y, r: Math.hypot( a.x - x, a.y - y ) };
  };
  let c: C = { ...pts[0], r: 0 };
  for ( let i = 1; i < pts.length; i += 1 ) {
    if ( !contains( c, pts[i] ) ) {
      c = { ...pts[i], r: 0 };
      for ( let j = 0; j < i; j += 1 ) {
        if ( !contains( c, pts[j] ) ) {
          c = fromTwo( pts[i], pts[j] );
          for ( let k = 0; k < j; k += 1 ) {
            if ( !contains( c, pts[k] ) ) c = fromThree( pts[i], pts[j], pts[k] );
          }
        }
      }
    }
  }
  return { lat: c.y / kmPerDegLat, lng: c.x / kmPerDegLng, radiusKm: c.r };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function clusterByKMeans( observations: any[], maxRadiusKm: number ): Map<string, {
  centerLat: number;
  centerLng: number;
  area: Circle;
  count: number;
  taxa: Map<number | string, HotspotSpecies>;
  observations: HotspotObservation[];
}> {
  // Extract valid positions paired with their original observation
  const points: LatLng[] = [];
  const obsForPoint: typeof observations = [];
  for ( const obs of observations ) {
    const coords = getObsCoords( obs );
    if ( coords ) {
      points.push( coords );
      obsForPoint.push( obs );
    }
  }

  const clusters = splitToRadiusConstraint( points, maxRadiusKm );

  const cells = new Map<string, {
    centerLat: number;
    centerLng: number;
    area: Circle;
    count: number;
    taxa: Map<number | string, HotspotSpecies>;
    observations: HotspotObservation[];
  }>();

  for ( const { centroid, memberIndices } of clusters ) {
    const key = `${centroid.lat.toFixed( 5 )},${centroid.lng.toFixed( 5 )}`;
    const taxa = new Map<number | string, HotspotSpecies>();
    const cellObservations: HotspotObservation[] = [];
    // Observations of the same species on the same day count once
    const seenSpeciesDays = new Set<string>();
    let count = 0;
    for ( const i of memberIndices ) {
      const obs = obsForPoint[i];
      const { taxon } = obs;
      const taxonKey: number | string | undefined = taxon?.id ?? taxon?.name;
      const day = obs.observed_on ?? obs.time_observed_at?.slice( 0, 10 );
      const speciesDayKey = taxonKey && day
        ? `${taxonKey}|${day}`
        : null;
      const isDuplicate = speciesDayKey !== null && seenSpeciesDays.has( speciesDayKey );
      if ( speciesDayKey ) seenSpeciesDays.add( speciesDayKey );
      if ( !isDuplicate ) count += 1;
      if ( taxonKey && !isDuplicate ) {
        const prev = taxa.get( taxonKey );
        if ( prev ) {
          prev.count += 1;
        } else {
          taxa.set( taxonKey, {
            id: taxon.id,
            name: taxon.name ?? "",
            preferred_common_name: taxon.preferred_common_name,
            iconic_taxon_name: taxon.iconic_taxon_name,
            count: 1,
          } );
        }
      }
      if ( obs.uuid ) {
        cellObservations.push( {
          uuid: obs.uuid,
          latitude: points[i].lat,
          longitude: points[i].lng,
        } );
      }
    }
    cells.set( key, {
      centerLat: centroid.lat,
      centerLng: centroid.lng,
      area: enclosingCircle( memberIndices.map( i => points[i] ) ),
      count,
      taxa,
      observations: cellObservations,
    } );
  }

  return cells;
}

const MAX_HOTSPOTS = 10;
const TOP_SPECIES = 3;
// What a species sure to be found counts for, next to 1 for each recorded one:
// predictions are a poor guide to which of several nearby places is best
const PREDICTED_WEIGHT = 0.5;
// Predictions are mentioned if they're at least this much of what ranks a hotspot
const SIGNIFICANT_SHARE = 0.25;
// Most suggestions with nothing recorded, so they don't crowd out the rest
const MAX_NEW_HOTSPOTS = 5;
// Of those, how many are kept for places where nobody has recorded anything, and
// the longest detour they're kept for. Ranking alone would leave them out, as
// what's known of them comes from places where people have looked.
const UNRECORDED_HOTSPOTS = 3;
const MAX_UNRECORDED_DETOUR_MINUTES = 60;
// New places to get driving times for, and how far apart they are
const MAX_NEW_CANDIDATES = 30;
// More, as many have no road
const MAX_UNRECORDED_CANDIDATES = 60;
const NEW_PLACE_SPACING_KM = 5;
// Places to look up the habitat of, for up to about 250 KB each
const MAX_HABITATS_CHECKED = 20;
const MAX_UNRECORDED_HABITATS_CHECKED = 10;
const COARSE_ROUTE_KM = 3;

// What a hotspot is ranked by, over the time it takes
const worth = ( observationCount: number, predictions: Prediction<HotspotSpecies>[] ) => (
  observationCount
    + PREDICTED_WEIGHT * predictions.reduce( ( sum, { chance } ) => sum + chance, 0 )
);

interface Candidate {
  id: string;
  centerLat: number;
  centerLng: number;
  area: Circle;
  count: number;
  species: HotspotSpecies[];
  observations: HotspotObservation[];
  isUnrecorded?: boolean;
}

// Somewhere the search found nothing
const newCandidate = (
  { latitude, longitude }: RoutePoint,
  radiusKm: number,
  isUnrecorded: boolean,
): Candidate => ( {
  id: `predicted-${latitude.toFixed( 5 )},${longitude.toFixed( 5 )}`,
  centerLat: latitude,
  centerLng: longitude,
  area: { lat: latitude, lng: longitude, radiusKm },
  count: 0,
  species: [],
  observations: [],
  isUnrecorded,
} );

const centerOf = ( { centerLat, centerLng }: Candidate ): RoutePoint => (
  { latitude: centerLat, longitude: centerLng }
);

// Later visits to 4,652 little-recorded places on US public land found fewer
// species new to the area the more had been recorded around them, falling with
// about this power of the count
const leftToFind = ( surrounding: number ) => ( surrounding + 30 ) ** -0.4;

// Places near the route where the search found nothing, the most promising for
// the time they take first
function pickNewPlaces(
  places: NearbyPlace[],
  promise: ( place: NearbyPlace ) => number,
  max: number,
  recorded: Candidate[],
  route: RoutePoint[],
  parkingMinutes: number,
  radiusKm: number,
): Candidate[] {
  const ranked = places
    .map( place => {
      const km = distanceToRouteKm( route, place.latitude, place.longitude );
      const minutes = ( 2 * km ) / ESTIMATED_DETOUR_KM_PER_MIN + parkingMinutes;
      return { place, cost: minutes / promise( place ) };
    } )
    .sort( ( a, b ) => a.cost - b.cost );
  const isApart = ( place: NearbyPlace, lat: number, lng: number, km: number ) => (
    distanceInKm( place.latitude, place.longitude, lat, lng ) >= km
  );
  const picked: NearbyPlace[] = [];
  for ( const { place } of ranked ) {
    if ( picked.length >= max ) break;
    if (
      picked.every( p => isApart( place, p.latitude, p.longitude, NEW_PLACE_SPACING_KM ) )
      && recorded.every( c => isApart( place, c.centerLat, c.centerLng, 2 * radiusKm ) )
    ) picked.push( place );
  }
  return picked.map( place => newCandidate( place, radiusKm, place.observationCount === 0 ) );
}

interface RouteHotspots {
  notice: HotspotNotice | null;
  hotspots: Hotspot[];
  routeCoords: RoutePoint[];
  routeDurationSec: number;
}

// The requests a search makes, in order, for saying which one failed
type SearchStep = "route" | "observations" | "driving_times";

// The road route through every stop, in order, and the hotspots along it.
// progress.step is the request being made, so a failure can say which.
async function findRouteHotspots(
  stops: RoutePoint[],
  filterParams: Record<string, unknown>,
  signal: AbortSignal,
  progress: { step: SearchStep },
): Promise<RouteHotspots> {
  // 1. Get the actual road route (through every stop, in order) and baseline travel time
  const {
    coords: routePoints,
    durationSec: directDurationSec,
  } = await fetchOSRMRoute( stops, { signal } );

  // Hotspot settings from filterParams, or their defaults
  const setting = <K extends keyof HotspotSettings>( key: K ) => (
    filterParams[key] as HotspotSettings[K] | undefined
  ) ?? DEFAULT_HOTSPOT_SETTINGS[key];
  const clusterRadiusKm = setting( "hotspotClusterRadiusKm" );
  const parkingMinutes = setting( "hotspotParkingMinutes" );
  const bboxPaddingKm = setting( "hotspotBboxPaddingKm" );
  const totalObs = setting( "hotspotObsPerPage" );
  const API_PAGE_SIZE = 200; // iNaturalist API cap

  // 2. iNaturalist calls for the whole route bounding box, paginating until
  // we reach the requested total (each page is capped at 200 by the API)
  const bbox = roundBboxOutward( routeBbox( routePoints, bboxPaddingKm ) );
  const observationParams = hotspotObservationParams( filterParams );
  const fetchPage = ( page: number ) => searchObservations( {
    ...bbox,
    per_page: API_PAGE_SIZE,
    page,
    order_by: "observed_on",
    order: "desc",
    fields: {
      uuid: true,
      geojson: true,
      time_observed_at: true,
      observed_on: true,
      taxon: {
        id: true,
        name: true,
        preferred_common_name: true,
        iconic_taxon_name: true,
        // For finding the species of a subspecies
        rank: true,
        rank_level: true,
        ancestor_ids: true,
      },
    },
    ...observationParams,
  }, { signal } );
  const numPages = Math.ceil( totalObs / API_PAGE_SIZE );
  progress.step = "observations";
  const pages = await Promise.all(
    Array.from( { length: numPages }, ( _, i ) => fetchPage( i + 1 ) ),
  );

  const observations = await rollUpToSpecies(
    pages.flatMap( p => p?.results ?? [] ).slice( 0, totalObs ),
    signal,
  );

  // 3. Cluster observations with k-means (diameter ≤ 2× clusterRadiusKm per cluster)
  const cells = clusterByKMeans( observations, clusterRadiusKm );

  const candidates: Candidate[] = [];

  cells.forEach( ( cell, key ) => {
    candidates.push( {
      id: `hotspot-${key}`,
      centerLat: cell.centerLat,
      centerLng: cell.centerLng,
      area: cell.area,
      count: cell.count,
      species: [...cell.taxa.values()].sort( ( a, b ) => b.count - a.count ),
      observations: cell.observations,
    } );
  } );

  // 4. When predicting, get ready to, and find places the search has nothing
  // for. If that fails, the recorded hotspots are still shown.
  let notice: HotspotNotice | null = null;
  const predictionFailed = ( predictionError: unknown ) => {
    if ( signal.aborted ) throw predictionError;
    notice = "prediction_failed";
    // No locations: the log can be read by anyone
    logger.warn( `hotspot_prediction_failed ${JSON.stringify( {
      offline: !onlineManager.isOnline( ),
      error: predictionError instanceof Error
        ? predictionError.message
        : String( predictionError ),
    } )}` );
  };
  let predictor: Predictor<HotspotSpecies> | null = null;
  let newPlaces: Candidate[] = [];
  let nearby: NearbyPlaces | null = null;
  if ( setting( "hotspotMode" ) === "model" && HABITATS_AVAILABLE ) {
    try {
      predictor = await makePredictor( candidates.map( candidate => ( {
        ...centerOf( candidate ),
        species: candidate.species,
      } ) ) );
      if ( predictor ) {
        const coarseRoute = thinRoute( routePoints, COARSE_ROUTE_KM );
        nearby = await fetchNearbyPlaces( coarseRoute, signal );
        const pick = (
          places: NearbyPlace[],
          promise: ( place: NearbyPlace ) => number,
          max: number,
        ) => pickNewPlaces(
          places,
          promise,
          max,
          candidates,
          coarseRoute,
          parkingMinutes,
          clusterRadiusKm,
        );
        newPlaces = [
          ...pick(
            nearby.unrecorded,
            place => leftToFind( place.surroundingCount ),
            MAX_UNRECORDED_CANDIDATES,
          ),
          // The most visited first
          ...pick(
            nearby.visited,
            place => Math.log( place.observationCount ),
            MAX_NEW_CANDIDATES,
          ),
        ];
      } else {
        notice = "no_prediction";
      }
    } catch ( predictionError ) {
      predictionFailed( predictionError );
    }
  }
  // Before looking up a place's habitat
  const firstGuess = ( candidate: Candidate ) => predictor?.predict(
    centerOf( candidate ),
    candidate.species,
  ) ?? [];

  // 5. Take the top candidates by the final ranking's ratio, with the detour
  // estimated as there and back from the nearest part of the route
  const thinnedRoute = thinRoute( routePoints );
  const topCandidates = candidates
    .map( candidate => {
      const distanceKm = distanceToRouteKm(
        thinnedRoute,
        candidate.centerLat,
        candidate.centerLng,
      );
      const detourMinutes = ( 2 * distanceKm ) / ESTIMATED_DETOUR_KM_PER_MIN;
      return {
        candidate,
        ratio: ( detourMinutes + parkingMinutes )
          / worth( candidate.count, firstGuess( candidate ) ),
      };
    } )
    .sort( ( a, b ) => a.ratio - b.ratio )
    .slice( 0, MAX_DETOUR_CANDIDATES )
    .map( ( { candidate } ) => candidate )
    .concat( newPlaces );

  // 6. Driving time added by visiting each candidate between the two stops it's
  // inserted between: d(A,P) + d(P,B) - d(A,B). OSRM table requests cover every
  // candidate in a few calls instead of one route request each. Each is routed
  // to its center, which OSRM snaps to the nearest road.
  progress.step = "driving_times";
  const detours = await fetchDetours( stops, topCandidates.map( centerOf ), signal );
  const rank = <T extends {
    candidate: Candidate;
    detourMinutes: number;
    predictions: Prediction<HotspotSpecies>[];
  }>( places: T[] ) => places
    // Nothing recorded or predicted
      .filter( ( { candidate, predictions } ) => worth( candidate.count, predictions ) > 0 )
      .map( place => ( {
        place,
        // Added travel time per observation, and predicted species (lower = better)
        cost: ( place.detourMinutes + parkingMinutes )
        / worth( place.candidate.count, place.predictions ),
      } ) )
      .sort( ( a, b ) => a.cost - b.cost )
      .map( ( { place } ) => place );
  const reachable = rank( topCandidates.flatMap( ( found, i ) => {
    const { detourSec, onRoad } = detours[i];
    if ( !Number.isFinite( detourSec ) ) return [];
    const detourMinutes = Math.max( 0, Math.round( detourSec / 60 ) );
    let candidate = found;
    if ( found.isUnrecorded ) {
      // The middle of an empty square can be water, or far from any road, so
      // the place is where a road crosses it, if one does
      const area = onRoad && nearby?.unrecordedAreaAt( onRoad );
      if ( !area || detourMinutes > MAX_UNRECORDED_DETOUR_MINUTES ) return [];
      candidate = { ...newCandidate( onRoad, clusterRadiusKm, true ), area };
    }
    return [{ candidate, detourMinutes, predictions: firstGuess( candidate ) }];
  } ) );

  // 7. Predict from the habitat too, at the places that predictions could rank
  // highest. The rest are left with what's recorded.
  const unchecked = reachable.filter( ( { predictions } ) => predictions.length > 0 );
  const unrecordedToCheck = unchecked
    .filter( ( { candidate } ) => candidate.isUnrecorded )
    .slice( 0, MAX_UNRECORDED_HABITATS_CHECKED );
  const checked = [
    ...unrecordedToCheck,
    ...unchecked
      .filter( ( { candidate } ) => !candidate.isUnrecorded )
      .slice( 0, MAX_HABITATS_CHECKED - unrecordedToCheck.length ),
  ];
  const suited = await Promise.allSettled( checked.map( ( { candidate } ) => (
    predictor?.fetchSuited( centerOf( candidate ), clusterRadiusKm )
  ) ) );
  if ( signal.aborted ) throw new Error( "Aborted" );
  const failed = suited.find( result => result.status === "rejected" );
  if ( failed && suited.every( result => result.status === "rejected" ) ) {
    predictionFailed( failed.reason );
  }
  const ranked = rank( reachable.map( place => {
    const result = suited[checked.indexOf( place )];
    return {
      ...place,
      predictions: ( result?.status === "fulfilled" && predictor?.predict(
        centerOf( place.candidate ),
        place.candidate.species,
        result.value,
      ) ) || [],
    };
  } ) );

  // 8. The best, some of them where nothing has been recorded, with predicted
  // species where they made much of a difference
  const chosen = new Set( ranked
    .filter( ( { candidate } ) => candidate.isUnrecorded )
    .slice( 0, UNRECORDED_HOTSPOTS ) );
  let newCount = chosen.size;
  ranked.forEach( place => {
    if ( chosen.size >= MAX_HOTSPOTS || chosen.has( place ) ) return;
    if ( place.candidate.count === 0 ) {
      if ( newCount >= MAX_NEW_HOTSPOTS ) return;
      newCount += 1;
    }
    chosen.add( place );
  } );
  const hotspots = ranked.filter( place => chosen.has( place ) ).map( ( {
    candidate, detourMinutes, predictions,
  } ): Hotspot => {
    const total = worth( candidate.count, predictions );
    const isSignificant = total - candidate.count >= SIGNIFICANT_SHARE * total;
    const predictedSpecies = isSignificant
      ? predictions.slice( 0, TOP_SPECIES ).map( ( { species } ) => ( { ...species, count: 0 } ) )
      : [];
    return {
      id: candidate.id,
      centerLatitude: candidate.centerLat,
      centerLongitude: candidate.centerLng,
      area: candidate.area,
      observationCount: candidate.count,
      detourMinutes,
      speciesCount: candidate.species.length,
      topSpecies: [...candidate.species, ...predictedSpecies].slice( 0, TOP_SPECIES ),
      observations: candidate.observations,
      ...( isSignificant && { predictedSpecies } ),
      ...( candidate.isUnrecorded && { isUnrecorded: true } ),
    };
  } );

  return {
    hotspots,
    notice,
    routeCoords: routePoints,
    routeDurationSec: directDurationSec,
  };
}

// The hotspots along the route through these stops, or none without at least
// two. Like Explore's other views, a search made before shows what the HTTP
// cache holds at once, then the latest.
export function useRouteHotspots(
  stops: RoutePoint[] | null,
  filterParams: Record<string, unknown>,
) {
  const {
    data, isLoading, error, refetch,
  } = useAuthenticatedQuery(
    ["routeHotspots", stops, filterParams],
    async ( { signal } ) => {
      const progress: { step: SearchStep } = { step: "route" };
      try {
        return await findRouteHotspots( stops ?? [], filterParams, signal, progress );
      } catch ( searchError ) {
        // Which request failed and whether offline, so a search that fails
        // offline names the request the HTTP cache couldn't answer. Offline,
        // every request is answered from the cache when it can be, so a
        // failure there is a miss. No locations: the log can be read by anyone.
        logger.warn( `hotspot_search_failed ${JSON.stringify( {
          step: progress.step,
          offline: !onlineManager.isOnline( ),
          // Whether an earlier request in this search came from the cache
          servedFromCache: wasServedFromCache( signal ),
          stops: stops?.length ?? 0,
          // An HTTP error's message is empty
          status: ( searchError as ErrorWithResponse )?.response?.status,
          error: searchError instanceof Error
            ? searchError.message
            : String( searchError ),
        } )}` );
        throw searchError;
      }
    },
    { enabled: !!stops && stops.length >= 2 },
  );

  return {
    hotspots: data?.hotspots ?? [],
    notice: data?.notice ?? null,
    routeCoords: data?.routeCoords ?? [],
    routeDurationSec: data?.routeDurationSec ?? null,
    loading: isLoading,
    refetch,
    error: error
      ? error.message || i18n.t( "Failed-to-load-hotspot-data" )
      : null,
  };
}
