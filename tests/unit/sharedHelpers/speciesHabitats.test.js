import { read } from "@dr.pogodin/react-native-fs";
import { NativeModules, Platform } from "react-native";
import { Bytes } from "sharedHelpers/cr3Metadata";
import {
  fetchHabitatTiles,
  fetchHabitatWeights,
  fetchSpeciesHabitat,
  fetchSuitedShares,
  rangeAroundTile,
  seaLevelTemperature,
  tilesInRegion,
} from "sharedHelpers/speciesHabitats";

const WORLD_WIDTH = 720;
const NORTH = 83.75;
// Everything from 130 to 120 W, and from row 200 to 249 of the range's image
const PIXELS = {
  lines: Uint8Array.from( { length: 50 * 4 }, ( _, i ) => ( i % 4 === 0
    ? 0
    : 255 ) ),
  box: {
    left: 100, top: 200, width: 20, height: 50,
  },
  worldWidth: WORLD_WIDTH,
  north: NORTH,
};
const SEATTLE = {
  latitude: 47.6, longitude: -122.3, latitudeDelta: 0.3, longitudeDelta: 0.2,
};

// A degree colder for each of the 180 rows down, and a tenth warmer per column
const gridValue = ( row, column ) => 300 - row * 10 + column;
const GRID = Buffer.alloc( 180 * 360 * 2 );
for ( let row = 0; row < 180; row += 1 ) {
  for ( let column = 0; column < 360; column += 1 ) {
    GRID.writeInt16LE( gridValue( row, column ), 2 * ( row * 360 + column ) );
  }
}
const HABITAT = { weights: [], temperatures: new Bytes( GRID.toString( "latin1" ) ) };

const makeFile = count => {
  const header = Buffer.alloc( 8 );
  header.write( "SHB2" );
  header.writeUInt32LE( count, 4 );
  const rows = Buffer.alloc( count * 34 );
  for ( let i = 0; i < count; i += 1 ) {
    rows.writeUInt32LE( ( i + 1 ) * 10, i * 34 );
    rows.writeInt8( ( i % 60 ) - 30, i * 34 + 4 );
    for ( let j = 0; j < 29; j += 1 ) rows.writeInt8( ( i % 50 ) - j * 2, i * 34 + 5 + j );
  }
  return Buffer.concat( [header, GRID, rows] );
};

describe( "species habitats", ( ) => {
  const originalOS = Platform.OS;
  const drawTile = jest.fn( );

  beforeEach( ( ) => {
    Platform.OS = "ios";
    NativeModules.HabitatMap = { drawTile };
    drawTile.mockReset( );
    drawTile.mockResolvedValue( "data:image/png;base64,AAAA" );
  } );

  afterEach( ( ) => {
    Platform.OS = originalOS;
    delete NativeModules.HabitatMap;
    read.mockReset( );
  } );

  describe( "fetchSpeciesHabitat", ( ) => {
    beforeEach( ( ) => {
      const file = makeFile( 300 );
      read.mockImplementation( async ( _path, length, position ) => file
        .subarray( position, position + length ).toString( "latin1" ) );
    } );

    it( "reads many species at once as it does each, without those not there", async ( ) => {
      const found = await fetchHabitatWeights( [3000, 10, 15, 640, 9999] );
      expect( [...found.keys( )] ).toEqual( [3000, 10, 640] );
      const { weights } = await fetchSpeciesHabitat( 640 );
      expect( found.get( 640 ) ).toEqual( weights );
    } );

    it( "asks how well a place suits species in the map tile it's in", async ( ) => {
      const suitedShares = jest.fn( async ( ) => [0.5, 1] );
      NativeModules.HabitatMap = { suitedShares };
      expect( await fetchSuitedShares( SEATTLE, 1.5, [[1, 2], [3, 4]] ) ).toEqual( [0.5, 1] );
      const [weights, z, x, y, seaLevel, across, down, meters] = suitedShares.mock.calls[0];
      expect( [weights, z, x, y, meters] ).toEqual( [[1, 2, 3, 4], 12, 656, 1430, 1500] );
      expect( seaLevel ).toHaveLength( 4 );
      // 122.3 W is 656.498 tiles from the date line
      expect( across ).toBeCloseTo( 0.498, 2 );
      expect( down ).toBeGreaterThan( 0 );
      expect( down ).toBeLessThan( 1 );
    } );

    it.each( [1, 64, 65, 299, 300] )( "reads what suits species %i", async nth => {
      const { weights, temperatures } = await fetchSpeciesHabitat( nth * 10 );
      expect( weights ).toHaveLength( 30 );
      expect( weights[0] ).toBeCloseTo( ( ( nth - 1 ) % 50 ) / 20 );
      expect( weights[28] ).toBeCloseTo( ( ( ( nth - 1 ) % 50 ) - 56 ) / 20 );
      expect( weights[29] ).toBe( ( ( ( nth - 1 ) % 60 ) - 30 ) / 2 );
      expect( seaLevelTemperature( temperatures, 89.5, -179.5 ) ).toBeCloseTo( 30 );
    } );

    it( "has none for a species that isn't in the file", async ( ) => {
      expect( await fetchSpeciesHabitat( 15 ) ).toBeNull( );
    } );

    it( "has none on Android", async ( ) => {
      Platform.OS = "android";
      expect( await fetchSpeciesHabitat( 10 ) ).toBeNull( );
      expect( read ).not.toHaveBeenCalled( );
    } );
  } );

  it( "smooths temperatures between cells, across the date line too", ( ) => {
    const at = ( latitude, longitude ) => seaLevelTemperature(
      HABITAT.temperatures,
      latitude,
      longitude,
    );
    expect( at( 47.5, -122.5 ) ).toBeCloseTo( gridValue( 42, 57 ) / 10 );
    expect( at( 47, -122 ) ).toBeCloseTo( gridValue( 42.5, 57.5 ) / 10 );
    // Halfway from the last column to the first
    expect( at( 47.5, -180 ) ).toBeCloseTo( gridValue( 42, 179.5 ) / 10 );
    expect( at( -89.9, 0.5 ) ).toBeCloseTo( gridValue( 179, 180 ) / 10, 1 );
  } );

  describe( "tilesInRegion", ( ) => {
    it( "covers the region with a handful of tiles", ( ) => {
      const {
        z, left, right, top, bottom,
      } = tilesInRegion( SEATTLE );
      expect( z ).toBe( 12 );
      // The tile Seattle is in, by the usual slippy map numbering
      expect( left ).toBeLessThanOrEqual( 656 );
      expect( right ).toBeGreaterThanOrEqual( 656 );
      expect( top ).toBeLessThanOrEqual( 1430 );
      expect( bottom ).toBeGreaterThanOrEqual( 1430 );
      expect( ( right - left + 1 ) * ( bottom - top + 1 ) ).toBeLessThan( 30 );
    } );

    it( "leaves a wide region to the range as a whole", ( ) => {
      expect( tilesInRegion( { ...SEATTLE, longitudeDelta: 5 } ) ).toBeNull( );
    } );

    it( "doesn't go finer than the land cover", ( ) => {
      expect( tilesInRegion( { ...SEATTLE, longitudeDelta: 0.001 } ).z ).toBe( 13 );
    } );
  } );

  it( "finds the range's pixels around a tile", ( ) => {
    // The tile that starts at 120 W, the east edge of the range
    const { range, u, span } = rangeAroundTile( PIXELS, 12, 4096 / 6, 1430 );
    expect( u ).toBeCloseTo( 1 );
    expect( span ).toBeCloseTo( 720 / 4096 );
    expect( range.slice( 4, 8 ) ).toEqual( [1, 0, 0, 0] );
  } );

  describe( "fetchHabitatTiles", ( ) => {
    const span = {
      z: 12, left: 650, right: 651, top: 1430, bottom: 1430,
    };

    it( "draws each tile once, where it goes", async ( ) => {
      const tiles = await fetchHabitatTiles( 1, HABITAT, PIXELS, span );
      expect( tiles.map( tile => tile.key ) ).toEqual( ["12/650/1430", "12/651/1430"] );
      const [[north, east], [south, west]] = tiles[0].bounds;
      expect( west ).toBeCloseTo( -122.871, 3 );
      expect( east ).toBeCloseTo( -122.783, 3 );
      expect( north ).toBeCloseTo( 47.636, 2 );
      expect( north - south ).toBeCloseTo( 0.059, 3 );
      const [nw, ne, sw] = drawTile.mock.calls[0][4];
      expect( nw ).toBeCloseTo( seaLevelTemperature( HABITAT.temperatures, north, west ) );
      expect( ne ).toBeGreaterThan( nw );
      expect( sw ).toBeLessThan( nw );
      await fetchHabitatTiles( 1, HABITAT, PIXELS, { ...span, right: 652 } );
      expect( drawTile ).toHaveBeenCalledTimes( 3 );
    } );

    it( "draws a tile again for another color", async ( ) => {
      await fetchHabitatTiles( 5, HABITAT, PIXELS, span, [1, 2, 3, 4] );
      await fetchHabitatTiles( 5, HABITAT, PIXELS, span, [5, 6, 7, 8] );
      expect( drawTile.mock.calls.map( args => args.at( -1 ) ) )
        .toEqual( [[1, 2, 3, 4], [1, 2, 3, 4], [5, 6, 7, 8], [5, 6, 7, 8]] );
    } );

    it( "leaves out tiles outside the range without drawing them", async ( ) => {
      const elsewhere = { ...span, left: 3000, right: 3001 };
      expect( await fetchHabitatTiles( 2, HABITAT, PIXELS, elsewhere ) ).toEqual( [] );
      expect( drawTile ).not.toHaveBeenCalled( );
    } );

    it( "leaves out tiles where nothing suits the species", async ( ) => {
      drawTile.mockResolvedValueOnce( null );
      expect( await fetchHabitatTiles( 3, HABITAT, PIXELS, span ) ).toHaveLength( 1 );
    } );

    it( "fails if a tile can't be drawn, and tries it again next time", async ( ) => {
      drawTile.mockRejectedValueOnce( new Error( "offline" ) );
      await expect( fetchHabitatTiles( 4, HABITAT, PIXELS, span ) ).rejects.toThrow( "offline" );
      expect( await fetchHabitatTiles( 4, HABITAT, PIXELS, span ) ).toHaveLength( 2 );
      expect( drawTile ).toHaveBeenCalledTimes( 3 );
    } );
  } );
} );
