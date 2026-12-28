import type { SpeciesTreeRow } from "sharedHelpers/taxonTree";
import {
  buildSpeciesTree, flattenSpeciesTree, idsToExpand, isMinorRank,
} from "sharedHelpers/taxonTree";

const taxon = (
  id: number,
  name: string,
  rank: string,
  rankLevel: number,
  parentId: number | null,
) => ( {
  id, name, rank, rank_level: rankLevel, parent_id: parentId,
} );

const TAXA = [
  taxon( 48460, "Life", "stateofmatter", 100, null ),
  taxon( 1, "Animalia", "kingdom", 70, 48460 ),
  taxon( 47126, "Plantae", "kingdom", 70, 48460 ),
  taxon( 5067, "Accipitridae", "family", 30, 1 ),
  taxon( 27, "Buteoninae", "subfamily", 27, 5067 ),
  taxon( 5179, "Buteo", "genus", 20, 27 ),
  taxon( 5212, "Buteo jamaicensis", "species", 10, 5179 ),
  taxon( 1001, "Buteo jamaicensis borealis", "subspecies", 5, 5212 ),
  taxon( 1002, "Buteo jamaicensis calurus", "subspecies", 5, 5212 ),
  taxon( 5206, "Buteo lineatus", "species", 10, 5179 ),
  taxon( 5112, "Accipiter", "genus", 20, 5067 ),
];

const names = ( rows: SpeciesTreeRow[] ) => rows.map(
  ( { node, depth } ) => `${depth} ${node.taxon.name}`,
);

describe( "isMinorRank", ( ) => {
  it( "folds ranks between the main ones, but not subspecies or unknown ranks", ( ) => {
    expect( isMinorRank( { rank: "tribe", rank_level: 25 } ) ).toBe( true );
    expect( isMinorRank( { rank: "family", rank_level: 30 } ) ).toBe( false );
    expect( isMinorRank( { rank: "subspecies", rank_level: 5 } ) ).toBe( false );
    expect( isMinorRank( { } ) ).toBe( false );
  } );
} );

describe( "buildSpeciesTree", ( ) => {
  const tree = buildSpeciesTree( TAXA );

  it( "starts at the kingdoms, most species first", ( ) => {
    expect( tree.rootIds ).toEqual( [1, 47126] );
  } );

  it( "counts subspecies as one species and a lone genus as one", ( ) => {
    expect( tree.nodes.get( 5212 )?.speciesCount ).toBe( 1 );
    expect( tree.nodes.get( 5179 )?.speciesCount ).toBe( 2 );
    expect( tree.nodes.get( 5067 )?.speciesCount ).toBe( 3 );
  } );

  it( "puts what's in a minor rank directly in the rank above", ( ) => {
    expect( tree.nodes.get( 5067 )?.childIds ).toEqual( [5179, 5112] );
  } );

  it( "keeps taxa whose parent is missing", ( ) => {
    expect( buildSpeciesTree( [taxon( 7, "Orphan", "genus", 20, 999 )] ).rootIds )
      .toEqual( [7] );
  } );

  it( "shows only what's open", ( ) => {
    expect( names( flattenSpeciesTree( tree, new Set( ) ) ) )
      .toEqual( ["0 Animalia", "0 Plantae"] );
    expect( names( flattenSpeciesTree( tree, new Set( [1, 5067] ) ) ) ).toEqual( [
      "0 Animalia", "1 Accipitridae", "2 Buteo", "2 Accipiter", "0 Plantae",
    ] );
  } );

  it( "opens down to where there's a choice", ( ) => {
    expect( idsToExpand( tree, 1 ) ).toEqual( [1, 5067] );
  } );
} );
