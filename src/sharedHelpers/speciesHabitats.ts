import { MainBundlePath } from "@dr.pogodin/react-native-fs";
import { NativeModules, Platform } from "react-native";
import type { Region } from "react-native-maps";
import { findTaxonRow, readFileBytes } from "sharedHelpers/bundledTable";
import { RANGE_COLOR } from "sharedHelpers/speciesRangeImage";
import type { RangePixels, SpeciesRange } from "sharedHelpers/speciesRanges";
import { latitudeAt, mercatorY } from "sharedHelpers/speciesRanges";

// The detail in a predicted range: which land cover suits the species, e.g.
// shorelines for a heron. Ranges are drawn in 0.5° squares, so once the map is
// zoomed in, the parts of them that suit it are drawn instead, from 10 m land
// cover downloaded for the tiles in view. HabitatMap.m does the drawing, and
// scripts/species_range/habitat_fit.py writes the file.
const HABITATS_PATH = `${MainBundlePath}/species_habitats.bin`;
const HEADER_BYTES = 8;
const FEATURES = 25;
const ROW_BYTES = 4 + FEATURES;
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

// What suits a species, or null if there's too little to tell: it had few
// records, or its habitat didn't predict where the rest of them were
export const fetchHabitatWeights = async ( taxonId: number ): Promise<number[] | null> => {
  if ( Platform.OS !== "ios" || !NativeModules.HabitatMap ) return null;
  const header = await readFileBytes( HABITATS_PATH, HEADER_BYTES, 0 );
  if ( header.text( 0, 4 ) !== "SHAB" ) throw new Error( "Not a species habitat file" );
  const row = await findTaxonRow( {
    path: HABITATS_PATH, position: HEADER_BYTES, rowBytes: ROW_BYTES, count: header.u32le( 4 ),
  }, taxonId );
  if ( !row ) return null;
  return Array.from( { length: FEATURES }, ( _, i ) => {
    const byte = row.bytes.u8( row.at + 4 + i );
    return WEIGHT_UNIT * ( byte > 127
      ? byte - 256
      : byte );
  } );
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

const drawn = new Map<string, Promise<string | null>>( );

const drawTile = (
  taxonId: number,
  weights: number[],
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
  const { HabitatMap } = NativeModules as { HabitatMap: HabitatMapModule };
  const tile = known ?? HabitatMap
    .drawTile( weights, z, x, y, range, u, v, span, RANGE_COLOR )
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
  weights: number[],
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
    const uri = await drawTile( taxonId, weights, pixels, z, x, y );
    const longitude = ( x / world ) * 360 - 180;
    const latitude = ( row: number ) => latitudeAt( ( 0.5 - row / world ) * 2 * Math.PI );
    return uri && {
      key: `${z}/${x}/${y}`,
      uri,
      bounds: [
        [latitude( y ), longitude + 360 / world],
        [latitude( y + 1 ), longitude],
      ] as SpeciesRange["bounds"],
    };
  } ) );
  return tiles.filter( tile => !!tile );
};
