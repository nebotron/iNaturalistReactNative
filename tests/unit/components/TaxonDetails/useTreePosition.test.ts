import { scrollYForTree } from "components/TaxonDetails/useTreePosition";

const makeTree = ( ancestorIds: number[], rowPositions: Record<number, number> ) => ( {
  taxon: { id: 9 },
  ancestors: ancestorIds.map( id => ( { id } ) ),
  filter: "all" as const,
  showAllRanks: false,
  rowPositions,
} );

const rowsAt = ( ys: Record<number, number> ) => ( id: number ) => ys[id];

describe( "scrollYForTree", ( ) => {
  it( "keeps the parent where it was, with the tapped child moving up under it", ( ) => {
    const tree = makeTree( [1, 2], { 1: 200, 2: 244, 9: 500 } );
    expect( scrollYForTree( { id: 9, tree }, rowsAt( { 1: 900, 2: 944, 9: 988 } ) ) ).toBe( 700 );
  } );

  it( "keeps the nearest ancestor still showing where the parent is folded away", ( ) => {
    const tree = makeTree( [1, 2], { 1: 200, 2: 244, 9: 500 } );
    expect( scrollYForTree( { id: 9, tree }, rowsAt( { 1: 900, 9: 944 } ) ) ).toBe( 700 );
  } );

  it( "keeps the tapped taxon where it was if its parent was scrolled away", ( ) => {
    const tree = makeTree( [1, 2], { 1: -444, 2: -400, 9: 500 } );
    expect( scrollYForTree( { id: 9, tree }, rowsAt( { 1: 900, 2: 944, 9: 988 } ) ) ).toBe( 488 );
  } );

  it( "keeps the topmost taxon where it was", ( ) => {
    const tree = makeTree( [], { 9: 300 } );
    expect( scrollYForTree( { id: 9, tree }, rowsAt( { 9: 750 } ) ) ).toBe( 450 );
  } );

  it( "never scrolls past the top", ( ) => {
    const tree = makeTree( [1], { 1: 600, 9: 644 } );
    expect( scrollYForTree( { id: 9, tree }, rowsAt( { 1: 500, 9: 544 } ) ) ).toBe( 0 );
  } );
} );
