import { TILE_URL } from "components/SharedComponents/Map/helpers/mapHelpers";
import { EARTH_RADIUS_KM } from "sharedHelpers/geoDistance";

// Places near a route to look for wildlife: where people already do, and where
// nobody has recorded anything, from the counts behind iNaturalist's map tiles.
// Ranking by what's recorded alone would only ever lead back to the former.

interface Point { latitude: number; longitude: number }

export interface NearbyPlace extends Point {
  // Observations of anything, ever, in the square around it
  observationCount: number;
  // The same within about 12 km
  surroundingCount: number;
}

export interface NearbyPlaces {
  visited: NearbyPlace[];
  unrecorded: NearbyPlace[];
  // The largest circle in the unrecorded square a point is in, if it's in one
  unrecordedAreaAt: ( point: Point ) => { lat: number; lng: number; radiusKm: number } | null;
}

// How far from the route to look
const REACH_KM = 15;
// Fewer observations could be someone passing by, or have obscured locations
const MIN_OBSERVATIONS = 20;
// The squares counted are about 1 km wide at the closer zoom, and 2 km at the
// wider one, at mid-latitudes
const MAX_ZOOM = 10;
const MIN_ZOOM = 9;
// Up to about 1 MB in all
const MAX_TILES = 24;
// Squares across a tile, and blocks of about 8 km to add up surroundings with
const TILE_SQUARES = 32;
const BLOCK_SQUARES: Record<number, number> = { [MAX_ZOOM]: 8, [MIN_ZOOM]: 4 };

const KM_PER_DEG = ( EARTH_RADIUS_KM * Math.PI ) / 180;

// Where a point is on a square world map this many units wide
const project = ( { latitude, longitude }: Point, size: number ) => {
  const sin = Math.sin( ( latitude * Math.PI ) / 180 );
  const x = Math.floor( ( ( longitude + 180 ) / 360 ) * size );
  return {
    x: ( ( x % size ) + size ) % size,
    y: Math.floor( ( 0.5 - Math.log( ( 1 + sin ) / ( 1 - sin ) ) / ( 4 * Math.PI ) ) * size ),
  };
};

// The middle of a square on that map
const middleOf = ( x: number, y: number, size: number ): Point => ( {
  latitude: ( Math.atan( Math.sinh( Math.PI * ( 1 - ( 2 * ( y + 0.5 ) ) / size ) ) ) * 180 )
    / Math.PI,
  longitude: ( ( x + 0.5 ) / size ) * 360 - 180,
} );

const tileAt = ( point: Point, zoom: number ) => {
  const { x, y } = project( point, 2 ** zoom );
  return `${zoom}/${x}/${y}`;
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
const fetchNearbyPlaces = async (
  route: Point[],
  signal: AbortSignal,
): Promise<NearbyPlaces> => {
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
    if ( !response.ok ) throw new Error( `Nearby places error: ${response.status}` );
    const page: {
      data?: Record<string, { latitude: number; longitude: number; cellCount: number }>;
    } = await response.json( );
    return Object.values( page.data ?? {} );
  } ) );

  // Tiles repeat the squares along each other's edges
  const size = 2 ** zoom * TILE_SQUARES;
  const block = BLOCK_SQUARES[zoom];
  const keyOf = ( x: number, y: number ) => y * size + ( ( x + size ) % size );
  const counts = new Map<number, number>( );
  const blocks = new Map<number, number>( );
  pages.flat( ).forEach( cell => {
    const { x, y } = project( cell, size );
    if ( counts.has( keyOf( x, y ) ) ) return;
    counts.set( keyOf( x, y ), cell.cellCount );
    const blockKey = keyOf( Math.floor( x / block ), Math.floor( y / block ) );
    blocks.set( blockKey, ( blocks.get( blockKey ) ?? 0 ) + cell.cellCount );
  } );
  const around = [-1, 0, 1].flatMap( down => [-1, 0, 1].map( across => [across, down] ) );
  const visited: NearbyPlace[] = [];
  const unrecorded: NearbyPlace[] = [];
  const unrecordedKeys = new Set<number>( );
  sampled.forEach( tile => {
    const [, tileX, tileY] = tile.split( "/" ).map( Number );
    for ( let i = 0; i < TILE_SQUARES ** 2; i += 1 ) {
      const x = tileX * TILE_SQUARES + ( i % TILE_SQUARES );
      const y = tileY * TILE_SQUARES + Math.floor( i / TILE_SQUARES );
      const observationCount = counts.get( keyOf( x, y ) ) ?? 0;
      const isEmpty = observationCount === 0;
      if ( isEmpty || observationCount >= MIN_OBSERVATIONS ) {
        const [blockX, blockY] = [Math.floor( x / block ), Math.floor( y / block )];
        ( isEmpty
          ? unrecorded
          : visited ).push( {
          ...middleOf( x, y, size ),
          observationCount,
          surroundingCount: around.reduce( ( sum, [across, down] ) => (
            sum + ( blocks.get( keyOf( blockX + across, blockY + down ) ) ?? 0 )
          ), 0 ),
        } );
        if ( isEmpty ) unrecordedKeys.add( keyOf( x, y ) );
      }
    }
  } );
  return {
    visited,
    unrecorded,
    unrecordedAreaAt: point => {
      const { x, y } = project( point, size );
      if ( !unrecordedKeys.has( keyOf( x, y ) ) ) return null;
      const { latitude, longitude } = middleOf( x, y, size );
      return {
        lat: latitude,
        lng: longitude,
        radiusKm: ( 180 / size ) * KM_PER_DEG * Math.cos( ( latitude * Math.PI ) / 180 ),
      };
    },
  };
};

export default fetchNearbyPlaces;
