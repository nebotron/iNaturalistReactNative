import fs from "fs";
import path from "path";

const PLUGIN = path.join(
  __dirname,
  "../../node_modules/vision-camera-plugin-inatvision/lib/module",
);

// The plugin's own dependency
const { cellToLatLng, latLngToCell } = jest.requireActual( "h3-js" );

// The plugin is mocked everywhere else
const { lookUpLocation } = jest.requireActual( `${PLUGIN}/lookUpLocation` );
const elevations = JSON.parse(
  fs.readFileSync( path.join( PLUGIN, "elevation_r4_5m.json" ), "utf8" ),
);

// patches/vision-camera-plugin-inatvision+*.patch packs the plugin's elevations.
// If this fails after updating the plugin, its table changed: pack it again.
describe( "the AI camera's elevation table", ( ) => {
  it( "gives every cell the elevation in the plugin's own table", ( ) => {
    const different = Object.keys( elevations ).filter( cell => {
      // Three-digit keys match no cell: lookups always use five
      if ( cell.length !== 5 ) return false;
      const [latitude, longitude] = cellToLatLng( `84${cell}ffffffff` );
      return lookUpLocation( { latitude, longitude } ).elevation !== elevations[cell];
    } );
    expect( different ).toEqual( [] );
  } );

  it( "says so when a cell isn't in the table", ( ) => {
    const places = [[0, -140], [-60, -120], [89.9, 0], [-89.9, 0], [37.8, -122.3]];
    places.forEach( ( [latitude, longitude] ) => {
      const cell = latLngToCell( latitude, longitude, 4 ).slice( 2, 7 );
      expect( lookUpLocation( { latitude, longitude } ).elevation )
        .toBe( elevations[cell] ?? -32768 );
    } );
  } );
} );
