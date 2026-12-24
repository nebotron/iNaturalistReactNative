import { NativeModules, Platform } from "react-native";
import type * as OfflineTaxonomy from "sharedHelpers/offlineTaxonomy";

const TAXONOMY = JSON.stringify( [
  { taxon_id: 48460, rank_level: 100, name: "Life" },
  { taxon_id: 3, rank_level: 50, name: "Aves" },
] );

// offlineTaxonomy reads NativeModules.TextFile and caches the taxonomy when it
// loads, so load a fresh copy for each test
const loadOfflineTaxonomy = ( ) => {
  const fs = { readFile: jest.fn( async ( ) => TAXONOMY ) };
  let module: typeof OfflineTaxonomy | undefined;
  jest.isolateModules( ( ) => {
    jest.doMock( "@dr.pogodin/react-native-fs", ( ) => fs );
    module = jest.requireActual<typeof OfflineTaxonomy>( "sharedHelpers/offlineTaxonomy" );
  } );
  return { module: module as typeof OfflineTaxonomy, fs };
};

describe( "offlineTaxonomy", ( ) => {
  const { OS } = Platform;

  beforeEach( ( ) => {
    Platform.OS = "ios";
  } );

  afterEach( ( ) => {
    Platform.OS = OS;
    delete ( NativeModules as { TextFile?: unknown } ).TextFile;
  } );

  it( "reads the taxonomy file through TextFile when it's there", async ( ) => {
    const readUtf8 = jest.fn( async ( ) => TAXONOMY );
    ( NativeModules as { TextFile?: unknown } ).TextFile = { readUtf8 };
    const { module, fs } = loadOfflineTaxonomy( );

    const ancestors = await module.getAncestorsFromTaxonomyFile( [48460, 3] );

    expect( readUtf8 ).toHaveBeenCalledTimes( 1 );
    expect( fs.readFile ).not.toHaveBeenCalled( );
    expect( ancestors ).toEqual( [
      {
        id: 48460, name: "Life", rank_level: 100, rank: "stateofmatter",
      },
      {
        id: 3, name: "Aves", rank_level: 50, rank: "class",
      },
    ] );
  } );

  it( "falls back to react-native-fs without TextFile", async ( ) => {
    const { module, fs } = loadOfflineTaxonomy( );

    const ancestors = await module.getAncestorsFromTaxonomyFile( [3] );

    expect( fs.readFile ).toHaveBeenCalledWith( expect.any( String ), "utf8" );
    expect( ancestors.map( taxon => taxon.name ) ).toEqual( ["Aves"] );
  } );
} );
