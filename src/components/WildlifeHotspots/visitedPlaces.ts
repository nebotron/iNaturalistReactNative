import { TILE_URL } from "components/SharedComponents/Map/helpers/mapHelpers";
import { EARTH_RADIUS_KM } from "sharedHelpers/geoDistance";

// Places near a route where people go to look for wildlife, whatever they
// recorded there and whenever, from the counts behind iNaturalist's map tiles.

interface Point { latitude: number; longitude: number }

export interface VisitedPlace extends Point {
  // How many observations there are in the square around it
  observationCount: number;
}

// How far from the route to look
const REACH_KM = 15;
// Fewer observations could be someone passing by, or have obscured locations
const MIN_OBSERVATIONS = 20;
// The squares counted are about 1 km wide at the closer zoom, and 2 km at the
// wider one, at mid-latitudes
const MAX_ZOOM = 10;
const MIN_ZOOM = 9;
const MAX_TILES = 12;

const KM_PER_DEG = ( EARTH_RADIUS_KM * Math.PI ) / 180;

const tileAt = ( { latitude, longitude }: Point, zoom: number ) => {
  const size = 2 ** zoom;
  const sin = Math.sin( ( latitude * Math.PI ) / 180 );
  const x = Math.floor( ( ( longitude + 180 ) / 360 ) * size );
  const y = Math.floor( ( 0.5 - Math.log( ( 1 + sin ) / ( 1 - sin ) ) / ( 4 * Math.PI ) ) * size );
  return `${zoom}/${( ( x % size ) + size ) % size}/${y}`;
};

// The tiles within reach of the route, in order along it
const tilesNear = ( route: Point[], zoom: number ) => {
  const tiles = new Set<string>( );
  route.forEach( ( { latitude, longitude } ) => {
    const kmPerDegLng = KM_PER_DEG * Math.max( 0.05, Math.cos( ( latitude * Math.PI ) / 180 ) );
    [0, -1, 1].forEach( north => [0, -1, 1].forEach( east => tiles.add( tileAt( {
      latitude: latitude + ( north * REACH_KM ) / KM_PER_DEG,
      longitude: longitude + ( east * REACH_KM ) / kmPerDegLng,
    }, zoom ) ) ) );
  } );
  return [...tiles];
};

// The route's points should be no more than a few km apart
const fetchVisitedPlaces = async (
  route: Point[],
  signal: AbortSignal,
): Promise<VisitedPlace[]> => {
  let zoom = MAX_ZOOM;
  let tiles = tilesNear( route, zoom );
  while ( tiles.length > MAX_TILES && zoom > MIN_ZOOM ) {
    zoom -= 1;
    tiles = tilesNear( route, zoom );
  }
  // A route too long for that is sampled evenly along its length
  const step = Math.max( 1, tiles.length / MAX_TILES );
  const sampled = Array.from(
    { length: Math.min( tiles.length, MAX_TILES ) },
    ( _, i ) => tiles[Math.floor( i * step )],
  );
  const pages = await Promise.all( sampled.map( async tile => {
    const response = await fetch(
      `${TILE_URL}/grid/${tile}.grid.json?verifiable=true`,
      { signal },
    );
    if ( !response.ok ) throw new Error( `Visited places error: ${response.status}` );
    const page: {
      data?: Record<string, { latitude: number; longitude: number; cellCount: number }>;
    } = await response.json( );
    return Object.values( page.data ?? {} );
  } ) );
  return pages.flat( )
    .filter( ( { cellCount } ) => cellCount >= MIN_OBSERVATIONS )
    .map( ( { latitude, longitude, cellCount } ) => (
      { latitude, longitude, observationCount: cellCount }
    ) );
};

export default fetchVisitedPlaces;
