import { TILE_URL } from "components/SharedComponents/Map/helpers/mapHelpers";
import { distanceInKm, EARTH_RADIUS_KM } from "sharedHelpers/geoDistance";

// Public land near a route where people have recorded little. Land comes from
// PAD-US, the US government's database of protected areas, which says whether
// the public may enter, so there is none outside the US. How much has been
// recorded comes from the counts behind iNaturalist's map tiles.

interface Point { latitude: number; longitude: number }

export interface PublicLand {
  name: string;
  manager: string | null;
  // Whether a point is on land open to the public
  isOpen: ( point: Point ) => boolean;
  latitude: number;
  longitude: number;
  // How much is likely left to find, from how little is recorded around it
  promise: number;
}

const PAD_US_URL = "https://edits.nationalmap.gov/arcgis/rest/services/PAD-US"
  + "/PAD_US_4_1/MapServer/0/query";
const PAGE_SIZE = 1000;
const MAX_PAGES = 4;
// How far from the route to look, and the smallest land worth a stop
const MAX_ROUTE_KM = 25;
const MIN_ACRES = 250;
// Points to describe the route with, few enough to fit in a URL
const MAX_ROUTE_POINTS = 60;
// How far apart places on the land are tried
const STEP_KM = 2.5;
const SURROUNDINGS_KM = 25;
// Candidates to look up a road for, as many as one request takes, and from any
// one piece of land, so a large one doesn't crowd out the rest
const MAX_CANDIDATES = 100;
const MAX_CANDIDATES_PER_LAND = 15;
// Zooming out past the minimum would make the squares that counts come in too
// wide
const MAX_TILE_ZOOM = 9;
const MIN_TILE_ZOOM = 7;
const MAX_TILES = 12;

const KM_PER_DEG = ( EARTH_RADIUS_KM * Math.PI ) / 180;
const kmPerDegLongitude = ( latitude: number ) => (
  KM_PER_DEG * Math.max( 0.05, Math.cos( ( latitude * Math.PI ) / 180 ) )
);

type Ring = [number, number][];

interface Feature {
  attributes: {
    Unit_Nm?: string | null;
    Loc_Nm?: string | null;
    Mang_Name?: string | null;
    Pub_Access: string;
  };
  geometry?: { rings?: Ring[] };
}

interface Area {
  name: string;
  manager: string | null;
  open: boolean;
  rings: Ring[];
  west: number;
  east: number;
  south: number;
  north: number;
}

// PAD-US's codes for the agencies that manage the most land. Others, mostly
// local, are left out.
const MANAGERS: Record<string, string> = {
  BLM: "Bureau of Land Management",
  FWS: "US Fish and Wildlife Service",
  NPS: "National Park Service",
  USFS: "US Forest Service",
  USACE: "US Army Corps of Engineers",
  USBR: "Bureau of Reclamation",
};

const toArea = ( { attributes, geometry }: Feature ): Area | null => {
  const rings = geometry?.rings ?? [];
  if ( rings.length === 0 ) return null;
  const area: Area = {
    name: ( attributes.Unit_Nm || attributes.Loc_Nm || "" ).trim( ),
    manager: MANAGERS[attributes.Mang_Name ?? ""] ?? null,
    open: attributes.Pub_Access === "OA",
    rings,
    west: Infinity,
    east: -Infinity,
    south: Infinity,
    north: -Infinity,
  };
  rings.forEach( ring => ring.forEach( ( [x, y] ) => {
    area.west = Math.min( area.west, x );
    area.east = Math.max( area.east, x );
    area.south = Math.min( area.south, y );
    area.north = Math.max( area.north, y );
  } ) );
  return area;
};

const contains = ( area: Area, { latitude: y, longitude: x }: Point ) => {
  if ( x < area.west || x > area.east || y < area.south || y > area.north ) return false;
  // Crossing any ring, a hole's included, switches between inside and outside
  let inside = false;
  area.rings.forEach( ring => {
    for ( let i = 1; i < ring.length; i += 1 ) {
      const [x1, y1] = ring[i - 1];
      const [x2, y2] = ring[i];
      if ( ( y1 > y ) !== ( y2 > y ) && x < ( ( x2 - x1 ) * ( y - y1 ) ) / ( y2 - y1 ) + x1 ) {
        inside = !inside;
      }
    }
  } );
  return inside;
};

const thinned = ( route: Point[], max: number ) => {
  const step = Math.max( 1, ( route.length - 1 ) / ( max - 1 ) );
  const kept = Math.min( max, route.length );
  return Array.from( { length: kept }, ( _, i ) => route[Math.round( i * step )] );
};

async function fetchJson<T>( url: string, signal: AbortSignal ): Promise<T> {
  const response = await fetch( url, { signal } );
  if ( !response.ok ) throw new Error( `Public land lookup error: ${response.status}` );
  return await response.json( ) as T;
}

async function fetchAreas( route: Point[], signal: AbortSignal ): Promise<Area[]> {
  const path = thinned( route, MAX_ROUTE_POINTS )
    .map( p => [Number( p.longitude.toFixed( 2 ) ), Number( p.latitude.toFixed( 2 ) )] );
  const areas: Area[] = [];
  for ( let page = 0; page < MAX_PAGES; page += 1 ) {
    const query = new URLSearchParams( {
      f: "json",
      where: `GIS_Acres>=${MIN_ACRES} AND Pub_Access IN ('OA','RA','XA')`,
      geometry: JSON.stringify( { paths: [path], spatialReference: { wkid: 4326 } } ),
      geometryType: "esriGeometryPolyline",
      inSR: "4326",
      outSR: "4326",
      distance: String( MAX_ROUTE_KM ),
      units: "esriSRUnit_Kilometer",
      spatialRel: "esriSpatialRelIntersects",
      outFields: "Unit_Nm,Loc_Nm,Mang_Name,Pub_Access",
      orderByFields: "GIS_Acres DESC",
      maxAllowableOffset: "0.003",
      geometryPrecision: "3",
      resultOffset: String( page * PAGE_SIZE ),
      resultRecordCount: String( PAGE_SIZE ),
    } );
    // eslint-disable-next-line no-await-in-loop
    const json = await fetchJson<{
      features?: Feature[];
      exceededTransferLimit?: boolean;
      error?: { message?: string };
    }>( `${PAD_US_URL}?${query.toString( )}`, signal );
    if ( !json.features ) {
      throw new Error( `Public land lookup error: ${json.error?.message ?? "no features"}` );
    }
    json.features.forEach( feature => {
      const area = toArea( feature );
      if ( area ) areas.push( area );
    } );
    if ( !json.exceededTransferLimit ) break;
  }
  return areas;
}

interface CountedPoint extends Point { count: number }

const tileAt = ( { latitude, longitude }: Point, zoom: number ) => {
  const size = 2 ** zoom;
  const sin = Math.sin( ( latitude * Math.PI ) / 180 );
  const x = Math.floor( ( ( longitude + 180 ) / 360 ) * size );
  const y = Math.floor( ( 0.5 - Math.log( ( 1 + sin ) / ( 1 - sin ) ) / ( 4 * Math.PI ) ) * size );
  return `${zoom}/${( ( x % size ) + size ) % size}/${y}`;
};

// How many observations there are around the route, as points standing for the
// observations in a square around them. On a long route the squares are up to
// 10 km wide, fine enough only for how much is recorded in the surroundings.
async function fetchCounts(
  route: Point[],
  taxonParams: Record<string, string>,
  signal: AbortSignal,
): Promise<CountedPoint[]> {
  const reachKm = MAX_ROUTE_KM + SURROUNDINGS_KM;
  // Every tile within reach of the route, as finely as the limit allows
  const tilesAt = ( zoom: number ) => {
    const tiles = new Set<string>( );
    thinned( route, 200 ).forEach( ( { latitude, longitude } ) => {
      for ( let north = -2; north <= 2; north += 1 ) {
        for ( let east = -2; east <= 2; east += 1 ) {
          tiles.add( tileAt( {
            latitude: latitude + ( north * reachKm ) / 2 / KM_PER_DEG,
            longitude: longitude + ( east * reachKm ) / 2 / kmPerDegLongitude( latitude ),
          }, zoom ) );
        }
      }
    } );
    return [...tiles];
  };
  let zoom = MAX_TILE_ZOOM;
  let tiles = tilesAt( zoom );
  while ( tiles.length > MAX_TILES && zoom > MIN_TILE_ZOOM ) {
    zoom -= 1;
    tiles = tilesAt( zoom );
  }
  const query = new URLSearchParams( { ...taxonParams, verifiable: "true" } ).toString( );
  const pages = await Promise.all( tiles.map( tile => fetchJson<{
    data?: Record<string, { latitude: number; longitude: number; cellCount: number }>;
  }>( `${TILE_URL}/grid/${tile}.grid.json?${query}`, signal ) ) );
  return pages.flatMap( page => Object.values( page.data ?? {} ).map( cell => ( {
    latitude: cell.latitude,
    longitude: cell.longitude,
    count: cell.cellCount,
  } ) ) );
}

// Adds up the observations within SURROUNDINGS_KM of a point. Counts are binned
// into squares that wide, so only the nine around the point are searched.
function counterAround( counts: CountedPoint[] ) {
  const farthestNorth = counts.reduce( ( max, p ) => Math.max( max, Math.abs( p.latitude ) ), 0 );
  const height = SURROUNDINGS_KM / KM_PER_DEG;
  const width = SURROUNDINGS_KM / kmPerDegLongitude( farthestNorth );
  const bins = new Map<string, CountedPoint[]>( );
  const rowOf = ( p: Point ) => Math.floor( p.latitude / height );
  const columnOf = ( p: Point ) => Math.floor( p.longitude / width );
  counts.forEach( p => {
    const key = `${rowOf( p )},${columnOf( p )}`;
    const bin = bins.get( key );
    if ( bin ) bin.push( p );
    else bins.set( key, [p] );
  } );
  return ( point: Point ) => {
    let sum = 0;
    for ( let row = rowOf( point ) - 1; row <= rowOf( point ) + 1; row += 1 ) {
      for ( let column = columnOf( point ) - 1; column <= columnOf( point ) + 1; column += 1 ) {
        sum += ( bins.get( `${row},${column}` ) ?? [] )
          .filter( p => (
            distanceInKm( p.latitude, p.longitude, point.latitude, point.longitude )
              <= SURROUNDINGS_KM
          ) )
          .reduce( ( total, p ) => total + p.count, 0 );
      }
    }
    return sum;
  };
}

// Later visits to 4,652 little-recorded places on US public land found fewer
// species new to the area the more had been recorded around it, falling with
// about this power of the count
const promiseOf = ( surrounding: number ) => ( surrounding + 30 ) ** -0.4;

interface PointNearRoute extends Point { kmAway: number }

const ROW_DEGREES = STEP_KM / KM_PER_DEG;

// Points on a grid around the route, by row. Row n is at n x ROW_DEGREES.
function pointsNear( route: Point[] ): Map<number, PointNearRoute[]> {
  const rows = new Map<number, Map<number, PointNearRoute>>( );
  const reach = Math.floor( MAX_ROUTE_KM / STEP_KM );
  // Every few kilometers of the route, however its points are spaced
  let last: Point | null = null;
  route.forEach( here => {
    if ( last && distanceInKm(
      last.latitude,
      last.longitude,
      here.latitude,
      here.longitude,
    ) < 2 * STEP_KM ) return;
    last = here;
    const middle = Math.round( here.latitude / ROW_DEGREES );
    for ( let row = middle - reach; row <= middle + reach; row += 1 ) {
      const latitude = row * ROW_DEGREES;
      const kmPerDegLng = kmPerDegLongitude( latitude );
      const columnDegrees = STEP_KM / kmPerDegLng;
      const columns = rows.get( row ) ?? new Map<number, PointNearRoute>( );
      rows.set( row, columns );
      const northKm = ( latitude - here.latitude ) * KM_PER_DEG;
      const center = Math.round( here.longitude / columnDegrees );
      for ( let column = center - reach; column <= center + reach; column += 1 ) {
        const longitude = column * columnDegrees;
        const kmAway = Math.hypot( northKm, ( longitude - here.longitude ) * kmPerDegLng );
        const point = columns.get( column );
        if ( !point ) columns.set( column, { latitude, longitude, kmAway } );
        else if ( kmAway < point.kmAway ) point.kmAway = kmAway;
      }
    }
  } );
  return new Map( [...rows].map( ( [row, columns] ) => [row, [...columns.values( )]] ) );
}

// The open area each point is in, for points in no area that isn't open. Areas
// can have tens of thousands of corners, so rather than testing each point
// against each, this finds where every edge crosses the rows of points.
function openAreas( areas: Area[], rows: Map<number, PointNearRoute[]> ) {
  const open = new Map<PointNearRoute, Area>( );
  const closed = new Set<PointNearRoute>( );
  areas.forEach( area => {
    const crossings = new Map<number, number[]>( );
    area.rings.forEach( ring => {
      for ( let i = 1; i < ring.length; i += 1 ) {
        const from = ring[i - 1];
        const to = ring[i];
        const lower = Math.min( from[1], to[1] );
        const upper = Math.max( from[1], to[1] );
        // The same rule as in contains, so a shared corner counts once
        for (
          let row = Math.ceil( lower / ROW_DEGREES );
          row * ROW_DEGREES < upper;
          row += 1
        ) {
          if ( rows.has( row ) ) {
            const x = ( ( to[0] - from[0] ) * ( row * ROW_DEGREES - from[1] ) )
              / ( to[1] - from[1] ) + from[0];
            const others = crossings.get( row );
            if ( others ) others.push( x );
            else crossings.set( row, [x] );
          }
        }
      }
    } );
    crossings.forEach( ( xs, row ) => {
      xs.sort( ( a, b ) => a - b );
      rows.get( row )?.forEach( point => {
        if ( point.longitude < xs[0] || point.longitude >= xs[xs.length - 1] ) return;
        // An odd number of crossings to one side means inside
        let inside = false;
        for ( let i = 0; i < xs.length && xs[i] <= point.longitude; i += 1 ) inside = !inside;
        if ( !inside ) return;
        if ( !area.open ) closed.add( point );
        else if ( !open.has( point ) ) open.set( point, area );
      } );
    } );
  } );
  closed.forEach( point => open.delete( point ) );
  return open;
}

// Places on public land near the route, those with the most left to find for
// the least driving first. taxonParams narrows what counts as
// recorded, e.g. to birds.
export async function findPublicLands(
  route: Point[],
  taxonParams: Record<string, string>,
  signal: AbortSignal,
): Promise<PublicLand[]> {
  const areas = await fetchAreas( route, signal );
  if ( !areas.some( area => area.open ) ) return [];
  const countAround = counterAround( await fetchCounts( route, taxonParams, signal ) );
  // Areas overlap: land inside one that isn't open to all isn't open
  const isOpen = ( point: Point ) => {
    const here = areas.filter( area => contains( area, point ) );
    return here.length > 0 && here.every( area => area.open );
  };
  const found: ( PublicLand & { value: number } )[] = [];
  openAreas( areas, pointsNear( route ) ).forEach( ( area, point ) => {
    if ( !area.name ) return;
    const promise = promiseOf( countAround( point ) );
    found.push( {
      latitude: point.latitude,
      longitude: point.longitude,
      name: area.name,
      manager: area.manager,
      isOpen,
      promise,
      // About a kilometer a minute there and back, plus a few minutes there
      value: promise / ( 2 * point.kmAway + 5 ),
    } );
  } );
  const perLand = new Map<string, number>( );
  return found.sort( ( a, b ) => b.value - a.value ).filter( ( { name } ) => {
    const before = perLand.get( name ) ?? 0;
    perLand.set( name, before + 1 );
    return before < MAX_CANDIDATES_PER_LAND;
  } ).slice( 0, MAX_CANDIDATES );
}
