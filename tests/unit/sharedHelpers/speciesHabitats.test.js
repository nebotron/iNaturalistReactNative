import { read } from "@dr.pogodin/react-native-fs";
import { NativeModules, Platform } from "react-native";
import {
  fetchHabitatTiles,
  fetchHabitatWeights,
  rangeAroundTile,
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

const makeFile = count => {
  const file = Buffer.alloc( 8 + count * 29 );
  file.write( "SHAB" );
  file.writeUInt32LE( count, 4 );
  for ( let i = 0; i < count; i += 1 ) {
    file.writeUInt32LE( ( i + 1 ) * 10, 8 + i * 29 );
    for ( let j = 0; j < 25; j += 1 ) file.writeInt8( ( i % 50 ) - j * 2, 12 + i * 29 + j );
  }
  return file;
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

  describe( "fetchHabitatWeights", ( ) => {
    beforeEach( ( ) => {
      const file = makeFile( 300 );
      read.mockImplementation( async ( _path, length, position ) => file
        .subarray( position, position + length ).toString( "latin1" ) );
    } );

    it.each( [1, 64, 65, 299, 300] )( "reads the weights of species %i", async nth => {
      const weights = await fetchHabitatWeights( nth * 10 );
      expect( weights ).toHaveLength( 25 );
      expect( weights[0] ).toBeCloseTo( ( ( nth - 1 ) % 50 ) / 20 );
      expect( weights[24] ).toBeCloseTo( ( ( ( nth - 1 ) % 50 ) - 48 ) / 20 );
    } );

    it( "has none for a species that isn't in the file", async ( ) => {
      expect( await fetchHabitatWeights( 15 ) ).toBeNull( );
    } );

    it( "has none on Android", async ( ) => {
      Platform.OS = "android";
      expect( await fetchHabitatWeights( 10 ) ).toBeNull( );
      expect( read ).not.toHaveBeenCalled( );
    } );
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
      const tiles = await fetchHabitatTiles( 1, [], PIXELS, span );
      expect( tiles.map( tile => tile.key ) ).toEqual( ["12/650/1430", "12/651/1430"] );
      const [[north, east], [south, west]] = tiles[0].bounds;
      expect( west ).toBeCloseTo( -122.871, 3 );
      expect( east ).toBeCloseTo( -122.783, 3 );
      expect( north ).toBeCloseTo( 47.636, 2 );
      expect( north - south ).toBeCloseTo( 0.059, 3 );
      await fetchHabitatTiles( 1, [], PIXELS, { ...span, right: 652 } );
      expect( drawTile ).toHaveBeenCalledTimes( 3 );
    } );

    it( "leaves out tiles outside the range without drawing them", async ( ) => {
      const elsewhere = { ...span, left: 3000, right: 3001 };
      expect( await fetchHabitatTiles( 2, [], PIXELS, elsewhere ) ).toEqual( [] );
      expect( drawTile ).not.toHaveBeenCalled( );
    } );

    it( "leaves out tiles where nothing suits the species", async ( ) => {
      drawTile.mockResolvedValueOnce( null );
      expect( await fetchHabitatTiles( 3, [], PIXELS, span ) ).toHaveLength( 1 );
    } );

    it( "fails if a tile can't be drawn, and tries it again next time", async ( ) => {
      drawTile.mockRejectedValueOnce( new Error( "offline" ) );
      await expect( fetchHabitatTiles( 4, [], PIXELS, span ) ).rejects.toThrow( "offline" );
      expect( await fetchHabitatTiles( 4, [], PIXELS, span ) ).toHaveLength( 2 );
      expect( drawTile ).toHaveBeenCalledTimes( 3 );
    } );
  } );
} );
