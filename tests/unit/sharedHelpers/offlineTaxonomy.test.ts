import { NativeModules } from "react-native";
import type * as OfflineTaxonomy from "sharedHelpers/offlineTaxonomy";

const TAXONOMY = [
  "parent_taxon_id,taxon_id,rank_level,leaf_class_id,iconic_class_id,"
    + "spatial_class_id,spatial_threshold,name",
  ",48460,100,,,,,Life",
  "355675,3,50,,,,,Aves",
  "",
].join( "\n" );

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
  afterEach( ( ) => {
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

  it( "reads a file with fewer columns", async ( ) => {
    const { module, fs } = loadOfflineTaxonomy( );
    fs.readFile.mockResolvedValueOnce(
      "parent_taxon_id,taxon_id,rank_level,leaf_class_id,name\r\n355675,3,50,,Aves\r\n",
    );

    expect( await module.getAncestorsFromTaxonomyFile( [3] ) ).toEqual( [
      {
        id: 3, name: "Aves", rank_level: 50, rank: "class",
      },
    ] );
  } );

  it( "tries again after a failed read", async ( ) => {
    const { module, fs } = loadOfflineTaxonomy( );
    fs.readFile.mockRejectedValueOnce( new Error( "no file" ) );

    await expect( module.getAncestorsFromTaxonomyFile( [3] ) ).rejects.toThrow( "no file" );
    const ancestors = await module.getAncestorsFromTaxonomyFile( [3] );

    expect( ancestors.map( taxon => taxon.name ) ).toEqual( ["Aves"] );
  } );
} );
