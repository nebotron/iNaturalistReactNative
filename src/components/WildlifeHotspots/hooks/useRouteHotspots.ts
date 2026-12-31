import { onlineManager } from "@tanstack/react-query";
import type { ErrorWithResponse } from "api/error";
import { searchObservations } from "api/observations";
import i18n from "i18next";
import fetchExpectedSpecies from "sharedHelpers/expectedSpecies";
import { distanceInKm, EARTH_RADIUS_KM } from "sharedHelpers/geoDistance";
import { preferCachedResponse, wasServedFromCache } from "sharedHelpers/httpCache";
import { log } from "sharedHelpers/logger";
import { useAuthenticatedQuery } from "sharedHooks";
import type { HotspotSettings } from "stores/createLayoutSlice";
import { DEFAULT_HOTSPOT_SETTINGS } from "stores/createLayoutSlice";

import type { PublicLand } from "../publicLands";
import { findPublicLands } from "../publicLands";

export interface RoutePoint {
  latitude: number;
  longitude: number;
}

export interface HotspotSpecies {
  id?: number;
  name: string;
  preferred_common_name?: string;
  iconic_taxon_name?: string;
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
  topSpecies: HotspotSpecies[];
  observations: HotspotObservation[];
  // How many more species a model expects here, when that's in the ranking
  expectedSpecies?: number;
  // Set for little-recorded public land, which has no cluster of observations.
  // Its observationCount is of those nearby.
  publicLand?: { name: string; manager: string | null };
}

// Why the search has less than the settings ask for
export type HotspotNotice = "no_prediction" | "no_public_land" | "public_land_failed";

const logger = log.extend( "useRouteHotspots" );

const OSRM_BASE = "https://router.project-osrm.org/route/v1/driving";
const OSRM_TABLE_BASE = "https://router.project-osrm.org/table/v1/driving";
// Hotspot settings ride along in filterParams but aren't iNaturalist API params
const HOTSPOT_PARAM_KEYS = Object.keys( DEFAULT_HOTSPOT_SETTINGS );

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

// Driving times in seconds between every pair of points, Infinity where unroutable
async function fetchOSRMDurationMatrix(
  points: RoutePoint[],
  signal: AbortSignal,
): Promise<number[][]> {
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
  return durations.map( row => row.map( d => d ?? Infinity ) );
}

// The nearest point on a road to each point
async function fetchOnRoads( points: RoutePoint[], signal: AbortSignal ): Promise<RoutePoint[]> {
  const response = await fetch(
    `${OSRM_TABLE_BASE}/${osrmCoords( points )}?sources=0&annotations=duration`,
    { signal },
  );
  if ( !response.ok ) throw new Error( `Routing service error: ${response.status}` );
  const data: { destinations?: { location: [number, number] }[] } = await response.json();
  if ( data.destinations?.length !== points.length ) throw new Error( "No roads found" );
  return data.destinations.map( ( { location: [longitude, latitude] } ) => (
    { latitude, longitude }
  ) );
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
// Infinity where unroutable.
async function fetchDetoursSec(
  stops: RoutePoint[],
  candidates: RoutePoint[],
  signal: AbortSignal,
): Promise<number[]> {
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
    if ( result.status === "rejected" ) return Infinity;
    const durations = result.value;
    const p = stops.length + j;
    const insertIdx = findBestInsertion( stops, candidate );
    const a = insertIdx - 1;
    const b = insertIdx;
    return durations[a][p] + durations[p][b] - durations[a][b];
  } ) );
}

// Km per degree of latitude/longitude, used to pad the bbox by a fixed distance
const KM_PER_DEG_LAT = ( EARTH_RADIUS_KM * Math.PI ) / 180;

// Route points closer together than this are skipped when estimating detours, since
// OSRM returns one every few metres on curves
const ROUTE_THINNING_KM = 0.5;

function thinRoute( coords: RoutePoint[] ): RoutePoint[] {
  const thinned: RoutePoint[] = [];
  coords.forEach( ( p, i ) => {
    const prev = thinned[thinned.length - 1];
    if (
      !prev
      || i === coords.length - 1
      || distanceInKm( prev.latitude, prev.longitude, p.latitude, p.longitude )
        >= ROUTE_THINNING_KM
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

// The taxa a search is limited to, none if it isn't, or null if they can't be
// told by id, as when it's for observations of unknown life
function searchedTaxonIds( filterParams: Record<string, unknown> ): number[] | null {
  if ( filterParams.iconic_taxa ) return null;
  const { taxon_id: taxonId } = filterParams;
  return taxonId
    ? String( taxonId ).split( "," ).map( Number )
    : [];
}

const MAX_PUBLIC_LANDS = 5;
const MAX_PUBLIC_LAND_DETOUR_MINUTES = 60;
// Land counts as little recorded with fewer observations than this around it
const PUBLIC_LAND_RADIUS_KM = 5;
const MAX_PUBLIC_LAND_OBSERVATIONS = 50;
// Places to count the observations around, a few at a time
const MAX_PUBLIC_LANDS_COUNTED = 30;
const PUBLIC_LANDS_COUNTED_AT_ONCE = 6;
// Suggested land is spread out: places this close are much the same
const PUBLIC_LAND_SPACING_KM = 10;

// Little-recorded public land worth a stop: where a road crosses it, best
// first by what's left to find per minute it adds
async function findPublicLandHotspots(
  stops: RoutePoint[],
  routePoints: RoutePoint[],
  filterParams: Record<string, unknown>,
  parkingMinutes: number,
  signal: AbortSignal,
): Promise<Hotspot[]> {
  const taxonParams = Object.fromEntries( ["taxon_id", "iconic_taxa"]
    .filter( key => filterParams[key] )
    .map( key => [key, String( filterParams[key] )] ) );
  const lands = await findPublicLands( routePoints, taxonParams, signal );
  if ( lands.length === 0 ) return [];
  // Much of this land has no road into it, or only one across private land
  const onRoads = await fetchOnRoads( lands.map( ( { latitude, longitude } ) => (
    { latitude, longitude }
  ) ), signal );
  const reachable: { land: PublicLand; point: RoutePoint }[] = [];
  lands.forEach( ( land, i ) => {
    const point = onRoads[i];
    if ( distanceInKm(
      land.latitude,
      land.longitude,
      point.latitude,
      point.longitude,
    ) <= PUBLIC_LAND_RADIUS_KM && land.isOpen( point ) ) reachable.push( { land, point } );
  } );
  const detoursSec = await fetchDetoursSec( stops, reachable.map( r => r.point ), signal );
  const ranked = reachable
    .map( ( { land, point }, i ) => ( { land, point, minutes: detoursSec[i] / 60 } ) )
    .filter( ( { minutes } ) => minutes <= MAX_PUBLIC_LAND_DETOUR_MINUTES )
    .map( place => ( { ...place, minutes: Math.max( 0, Math.round( place.minutes ) ) } ) )
    .sort( ( a, b ) => ( a.minutes + parkingMinutes ) / a.land.promise
      - ( b.minutes + parkingMinutes ) / b.land.promise );
  const picked: ( typeof ranked[number] & { observationCount: number } )[] = [];
  const isApart = ( place: typeof ranked[number], other: typeof ranked[number] ) => (
    other.land.name !== place.land.name && distanceInKm(
      other.point.latitude,
      other.point.longitude,
      place.point.latitude,
      place.point.longitude,
    ) >= PUBLIC_LAND_SPACING_KM
  );
  let candidates = ranked;
  let counted = 0;
  while (
    candidates.length > 0
    && picked.length < MAX_PUBLIC_LANDS
    && counted < MAX_PUBLIC_LANDS_COUNTED
  ) {
    const next = candidates.slice( 0, PUBLIC_LANDS_COUNTED_AT_ONCE );
    counted += next.length;
    // eslint-disable-next-line no-await-in-loop
    const pages = await Promise.allSettled( next.map( ( { point } ) => searchObservations( {
      ...taxonParams,
      lat: Number( point.latitude.toFixed( 4 ) ),
      lng: Number( point.longitude.toFixed( 4 ) ),
      radius: PUBLIC_LAND_RADIUS_KM,
      verifiable: true,
      per_page: 0,
    }, { signal } ) ) );
    // A place whose count fails is passed over
    if ( pages.every( page => page.status === "rejected" ) ) {
      throw ( pages[0] as PromiseRejectedResult ).reason;
    }
    next.forEach( ( place, i ) => {
      const page = pages[i];
      const observationCount = page.status === "fulfilled" && page.value?.total_results;
      if (
        typeof observationCount === "number"
        && observationCount < MAX_PUBLIC_LAND_OBSERVATIONS
        && picked.length < MAX_PUBLIC_LANDS
        && picked.every( other => isApart( place, other ) )
      ) picked.push( { ...place, observationCount } );
    } );
    candidates = candidates.slice( next.length )
      .filter( place => picked.every( other => isApart( place, other ) ) );
  }
  return picked.map( ( {
    land, point, minutes, observationCount,
  } ) => ( {
    id: `public-land-${point.latitude.toFixed( 5 )},${point.longitude.toFixed( 5 )}`,
    centerLatitude: point.latitude,
    centerLongitude: point.longitude,
    area: { lat: point.latitude, lng: point.longitude, radiusKm: PUBLIC_LAND_RADIUS_KM },
    observationCount,
    detourMinutes: minutes,
    speciesCount: 0,
    topSpecies: [],
    observations: [],
    publicLand: { name: land.name, manager: land.manager },
  } ) );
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
  const nonApiParamKeys = [
    "swlat", "swlng", "nelat", "nelng", "lat", "lng", "radius", "place_id",
    "per_page", "page",
    ...HOTSPOT_PARAM_KEYS,
  ];
  const nonLocationParams = Object.fromEntries(
    Object.entries( filterParams ).filter( ( [key] ) => !nonApiParamKeys.includes( key ) ),
  );
  const fetchPage = ( page: number ) => searchObservations( {
    ...bbox,
    per_page: API_PAGE_SIZE,
    page,
    verifiable: true,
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
      },
    },
    ...nonLocationParams,
  }, { signal } );
  const numPages = Math.ceil( totalObs / API_PAGE_SIZE );
  progress.step = "observations";
  const pages = await Promise.all(
    Array.from( { length: numPages }, ( _, i ) => fetchPage( i + 1 ) ),
  );

  const observations = pages.flatMap( p => p?.results ?? [] ).slice( 0, totalObs );

  // 3. Cluster observations with k-means (diameter ≤ 2× clusterRadiusKm per cluster)
  const cells = clusterByKMeans( observations, clusterRadiusKm );

  // 4. Take the top candidates by the final ranking's ratio, with the detour
  // estimated as there and back from the nearest part of the route, and without
  // any expected species, which are only looked up for these
  const candidates: {
    id: string;
    centerLat: number;
    centerLng: number;
    area: Circle;
    count: number;
    speciesCount: number;
    topSpecies: HotspotSpecies[];
    observations: HotspotObservation[];
  }[] = [];

  cells.forEach( ( cell, key ) => {
    const topSpecies: HotspotSpecies[] = [...cell.taxa.values()]
      .sort( ( a, b ) => b.count - a.count )
      .slice( 0, 3 );

    candidates.push( {
      id: `hotspot-${key}`,
      centerLat: cell.centerLat,
      centerLng: cell.centerLng,
      area: cell.area,
      count: cell.count,
      speciesCount: cell.taxa.size,
      topSpecies,
      observations: cell.observations,
    } );
  } );

  const thinnedRoute = thinRoute( routePoints );
  const topCandidates = candidates
    .map( candidate => {
      const distanceKm = distanceToRouteKm(
        thinnedRoute,
        candidate.centerLat,
        candidate.centerLng,
      );
      const detourMinutes = ( 2 * distanceKm ) / ESTIMATED_DETOUR_KM_PER_MIN;
      return { candidate, ratio: ( detourMinutes + parkingMinutes ) / candidate.count };
    } )
    .sort( ( a, b ) => a.ratio - b.ratio )
    .slice( 0, MAX_DETOUR_CANDIDATES )
    .map( ( { candidate } ) => candidate );

  // Each candidate is routed to its center, which OSRM snaps to the
  // nearest road
  const centers = topCandidates.map( c => ( {
    latitude: c.centerLat,
    longitude: c.centerLng,
  } ) );

  // 5. Driving time added by visiting each candidate between the two stops it's
  // inserted between: d(A,P) + d(P,B) - d(A,B). OSRM table requests cover every
  // candidate in a few calls instead of one route request each.
  progress.step = "driving_times";
  const detoursSec = await fetchDetoursSec( stops, centers, signal );
  const withDetours: Hotspot[] = [];
  topCandidates.forEach( ( candidate, i ) => {
    if ( !Number.isFinite( detoursSec[i] ) ) return;
    withDetours.push( {
      id: candidate.id,
      centerLatitude: candidate.centerLat,
      centerLongitude: candidate.centerLng,
      area: candidate.area,
      observationCount: candidate.count,
      detourMinutes: Math.max( 0, Math.round( detoursSec[i] / 60 ) ),
      speciesCount: candidate.speciesCount,
      topSpecies: candidate.topSpecies,
      observations: candidate.observations,
    } );
  } );

  // 6. Add what the model expects to what's been recorded, in that mode
  const mode = setting( "hotspotMode" );
  let notice: HotspotNotice | null = null;
  if ( mode === "model" ) {
    const taxonIds = searchedTaxonIds( filterParams );
    const expected = taxonIds && await fetchExpectedSpecies( withDetours.map( hotspot => ( {
      latitude: hotspot.centerLatitude,
      longitude: hotspot.centerLongitude,
    } ) ), taxonIds );
    if ( expected ) {
      withDetours.forEach( ( hotspot, i ) => { hotspot.expectedSpecies = expected[i]; } );
    } else {
      notice = "no_prediction";
    }
  }

  // 7. Rank by ratio of added travel time to observations, and expected
  // species if any (lower = better)
  const cost = ( hotspot: Hotspot ) => ( hotspot.detourMinutes + parkingMinutes )
    / ( hotspot.observationCount + ( hotspot.expectedSpecies ?? 0 ) );
  withDetours.sort( ( a, b ) => cost( a ) - cost( b ) );
  let hotspots = withDetours.slice( 0, 10 );

  // 8. In the public land mode, every other suggestion is little-recorded land,
  // while there is some. A failed lookup leaves the hotspots as they are.
  if ( mode === "publicLands" ) {
    try {
      const lands = await findPublicLandHotspots(
        stops,
        routePoints,
        filterParams,
        parkingMinutes,
        signal,
      );
      if ( lands.length === 0 ) notice = "no_public_land";
      hotspots = Array.from(
        { length: Math.max( hotspots.length, lands.length ) },
        ( _, i ) => [hotspots[i], lands[i]],
      ).flat( ).filter( Boolean );
    } catch ( landError ) {
      if ( signal.aborted ) throw landError;
      notice = "public_land_failed";
      // No locations: the log can be read by anyone
      logger.warn( `hotspot_public_land_failed ${JSON.stringify( {
        offline: !onlineManager.isOnline( ),
        error: landError instanceof Error
          ? landError.message
          : String( landError ),
      } )}` );
    }
  }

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
