import { MainBundlePath } from "@dr.pogodin/react-native-fs";
import { NativeModules, Platform } from "react-native";
import type { Region } from "react-native-maps";
import { findTaxonRow, readFileBytes } from "sharedHelpers/bundledTable";
import type { Bytes } from "sharedHelpers/cr3Metadata";
import { RANGE_COLOR } from "sharedHelpers/speciesRangeImage";
import type { RangePixels, SpeciesRange } from "sharedHelpers/speciesRanges";
import { latitudeAt, mercatorY } from "sharedHelpers/speciesRanges";

// The detail in a predicted range: which land cover and terrain suit the
// species, e.g. shorelines for a heron or cold slopes for a pika. Ranges are
// drawn in 0.5° squares, so once the map is zoomed in, the parts of them that
// suit it are drawn instead, from 10 m land cover and elevation downloaded for
// the tiles in view. HabitatMap.m does the drawing, and
// scripts/species_range/habitat_fit.py writes the file.
const HABITATS_PATH = `${MainBundlePath}/species_habitats.bin`;
const HEADER_BYTES = 8;
const FEATURES = 29;
const ROW_BYTES = 4 + 1 + FEATURES;
// Yearly mean temperatures at sea level, in tenths of a degree, per 1° cell
const GRID_ROWS = 180;
const GRID_COLUMNS = 360;
const GRID_BYTES = GRID_ROWS * GRID_COLUMNS * 2;
const WEIGHT_UNIT = 1 / 20;

// Tiles any wider would be too coarse to show a shoreline, and any narrower
// would be finer than the land cover
const MIN_ZOOM = 10;
const MAX_ZOOM = 13;
// Tiles across the map, at least
const MIN_TILES_ACROSS = 1.5;
// Drawn tiles kept, about 10 KB each
const MAX_KEPT_TILES = 200;

interface HabitatMapModule {
  drawTile: (
    weights: number[],
    z: number,
    x: number,
    y: number,
    seaLevel: number[],
    range: number[],
    u: number,
    v: number,
    span: number,
    color: number[],
  ) => Promise<string | null>;
}

export interface TileSpan {
  z: number;
  // Tiles from the date line, which may run past either side of the world
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface HabitatTile {
  key: string;
  uri: string;
  bounds: SpeciesRange["bounds"];
}

export interface SpeciesHabitat {
  // What the tile's scores are made of, then the species' usual temperature
  weights: number[];
  temperatures: Bytes;
}

let temperatures: Promise<Bytes> | null = null;
const readTemperatures = ( ) => {
  temperatures ||= readFileBytes( HABITATS_PATH, GRID_BYTES, HEADER_BYTES ).catch( error => {
    temperatures = null;
    throw error;
  } );
  return temperatures;
};

const signed = ( value: number, bits: number ) => ( value >= 2 ** ( bits - 1 )
  ? value - 2 ** bits
  : value );

// The yearly mean temperature a place would have at sea level, smoothed between
// the centers of cells
export const seaLevelTemperature = ( grid: Bytes, latitude: number, longitude: number ) => {
  const down = Math.min( Math.max( 90 - latitude - 0.5, 0 ), GRID_ROWS - 1.001 );
  const across = longitude + 180 - 0.5;
  const row = Math.floor( down );
  const column = Math.floor( across );
  const cell = ( y: number, x: number ) => signed( grid.u16le(
    2 * ( y * GRID_COLUMNS + ( ( x + GRID_COLUMNS ) % GRID_COLUMNS ) ),
  ), 16 ) / 10;
  const along = ( y: number ) => cell( y, column )
    + ( across - column ) * ( cell( y, column + 1 ) - cell( y, column ) );
  return along( row ) + ( down - row ) * ( along( row + 1 ) - along( row ) );
};

// What suits a species, or null if there's too little to tell: it had few
// records, or its habitat didn't predict where the rest of them were
export const fetchSpeciesHabitat = async (
  taxonId: number,
): Promise<SpeciesHabitat | null> => {
  if ( Platform.OS !== "ios" || !NativeModules.HabitatMap ) return null;
  const header = await readFileBytes( HABITATS_PATH, HEADER_BYTES, 0 );
  if ( header.text( 0, 4 ) !== "SHB2" ) throw new Error( "Not a species habitat file" );
  const row = await findTaxonRow( {
    path: HABITATS_PATH,
    position: HEADER_BYTES + GRID_BYTES,
    rowBytes: ROW_BYTES,
    count: header.u32le( 4 ),
  }, taxonId );
  if ( !row ) return null;
  const numberAt = ( i: number ) => signed( row.bytes.u8( row.at + 4 + i ), 8 );
  return {
    weights: [
      ...Array.from( { length: FEATURES }, ( _, i ) => WEIGHT_UNIT * numberAt( i + 1 ) ),
      // In half degrees
      numberAt( 0 ) / 2,
    ],
    temperatures: await readTemperatures( ),
  };
};

const tileRow = ( latitude: number, z: number ) => Math.min(
  2 ** z - 1,
  Math.max( 0, Math.floor( ( 0.5 - mercatorY( latitude ) / ( 2 * Math.PI ) ) * 2 ** z ) ),
);

// The tiles that cover a region, or null if it's too wide for this detail
export const tilesInRegion = ( {
  latitude, longitude, latitudeDelta, longitudeDelta,
}: Region ): TileSpan | null => {
  const zoom = Math.ceil( Math.log2( ( 360 * MIN_TILES_ACROSS ) / longitudeDelta ) );
  if ( !( zoom >= MIN_ZOOM ) ) return null;
  const z = Math.min( zoom, MAX_ZOOM );
  const column = ( degrees: number ) => Math.floor( ( ( degrees + 180 ) / 360 ) * 2 ** z );
  return {
    z,
    left: column( longitude - longitudeDelta / 2 ),
    right: column( longitude + longitudeDelta / 2 ),
    top: tileRow( Math.min( latitude + latitudeDelta / 2, 85 ), z ),
    bottom: tileRow( Math.max( latitude - latitudeDelta / 2, -85 ), z ),
  };
};

const isInRange = ( { lines, box, worldWidth }: RangePixels, column: number, row: number ) => {
  const x = ( ( column + worldWidth ) % worldWidth ) - box.left;
  const y = row - box.top;
  if ( x < 0 || y < 0 || x >= box.width || y >= box.height ) return 0;
  const stride = 1 + Math.ceil( box.width / 8 );
  // eslint-disable-next-line no-bitwise
  return ( lines[y * stride + 1 + ( x >> 3 )] >> ( 7 - ( x & 7 ) ) ) & 1;
};

// The 4 x 4 pixels of the range around a tile, and where the tile is in them
export const rangeAroundTile = ( pixels: RangePixels, z: number, x: number, y: number ) => {
  const span = pixels.worldWidth / 2 ** z;
  const across = x * span;
  const down = y * span
    - ( 0.5 - mercatorY( pixels.north ) / ( 2 * Math.PI ) ) * pixels.worldWidth;
  const left = Math.floor( across ) - 1;
  const top = Math.floor( down ) - 1;
  return {
    range: Array.from(
      { length: 16 },
      ( _, i ) => isInRange( pixels, left + ( i % 4 ), top + Math.floor( i / 4 ) ),
    ),
    u: across - left,
    v: down - top,
    span,
  };
};

// The outline of a tile: north, east, south, west
const tileEdges = ( z: number, x: number, y: number ) => {
  const world = 2 ** z;
  const longitude = ( x / world ) * 360 - 180;
  const latitude = ( row: number ) => latitudeAt( ( 0.5 - row / world ) * 2 * Math.PI );
  return {
    north: latitude( y ),
    east: longitude + 360 / world,
    south: latitude( y + 1 ),
    west: longitude,
  };
};

const drawn = new Map<string, Promise<string | null>>( );

const drawTile = (
  taxonId: number,
  { weights, temperatures: grid }: SpeciesHabitat,
  pixels: RangePixels,
  z: number,
  x: number,
  y: number,
): Promise<string | null> => {
  const {
    range, u, v, span,
  } = rangeAroundTile( pixels, z, x, y );
  if ( !range.includes( 1 ) ) return Promise.resolve( null );
  const key = `${taxonId}/${z}/${x}/${y}`;
  const known = drawn.get( key );
  // The most recently used go last, and the first are dropped
  drawn.delete( key );
  const {
    north, east, south, west,
  } = tileEdges( z, x, y );
  const seaLevel = [[north, west], [north, east], [south, west], [south, east]]
    .map( ( [latitude, longitude] ) => seaLevelTemperature( grid, latitude, longitude ) );
  const { HabitatMap } = NativeModules as { HabitatMap: HabitatMapModule };
  const tile = known ?? HabitatMap
    .drawTile( weights, z, x, y, seaLevel, range, u, v, span, RANGE_COLOR )
    .catch( error => {
      drawn.delete( key );
      throw error;
    } );
  drawn.set( key, tile );
  if ( drawn.size > MAX_KEPT_TILES ) drawn.delete( [...drawn.keys( )][0] );
  return tile;
};

// Draws the tiles with any of the range that suits the species in them. Fails
// if any can't be drawn, e.g. offline: a gap would look like unsuitable land.
export const fetchHabitatTiles = async (
  taxonId: number,
  habitat: SpeciesHabitat,
  pixels: RangePixels,
  {
    z, left, right, top, bottom,
  }: TileSpan,
): Promise<HabitatTile[]> => {
  const world = 2 ** z;
  const places = [];
  for ( let y = top; y <= bottom; y += 1 ) {
    for ( let x = left; x <= right; x += 1 ) places.push( { x: ( x + world ) % world, y } );
  }
  const tiles = await Promise.all( places.map( async ( { x, y } ) => {
    const uri = await drawTile( taxonId, habitat, pixels, z, x, y );
    const {
      north, east, south, west,
    } = tileEdges( z, x, y );
    return uri && {
      key: `${z}/${x}/${y}`,
      uri,
      bounds: [[north, east], [south, west]] as SpeciesRange["bounds"],
    };
  } ) );
  return tiles.filter( tile => !!tile );
};
