import type { PosterSpecies } from "components/Explore/helpers/posterLayout";
import layoutPoster, {
  MAX_DIAMETER,
  MIN_DIAMETER,
  MIXED_COLOR,
  stickerDiameter,
} from "components/Explore/helpers/posterLayout";

const LIFE = 48460;
const ANIMALIA = 1;
const PLANTAE = 47126;
const AVES = 3;
const CORVIDAE = 7823;
const ROSACEAE = 47148;

const species = (
  id: number,
  ancestorIds: number[],
  iconicTaxonName: string,
  count = 10,
): PosterSpecies => ( {
  id,
  name: `Species ${id}`,
  iconicTaxonName,
  ancestorIds,
  count,
} );

// A small sticker between two big ones is the tightest fit on a ring
const alternatingCount = ( i: number ) => ( i % 2 === 0
  ? 1000
  : 1 );

const crow = species( 8021, [LIFE, ANIMALIA, AVES, CORVIDAE], "Aves", 500 );
const jay = species( 8229, [LIFE, ANIMALIA, AVES, CORVIDAE], "Aves", 50 );
const robin = species( 12727, [LIFE, ANIMALIA, AVES], "Aves", 5 );
const rose = species( 47149, [LIFE, PLANTAE, ROSACEAE], "Plantae", 1 );

describe( "layoutPoster", ( ) => {
  it( "lays out nothing for no species", ( ) => {
    expect( layoutPoster( [] ) ).toEqual( {
      size: 0, leaves: [], branches: [], edges: [], clades: [],
    } );
  } );

  it( "puts every species on the poster once", ( ) => {
    const layout = layoutPoster( [crow, jay, robin, rose] );
    expect( layout.leaves.map( leaf => leaf.species.id ).sort( ) )
      .toEqual( [crow.id, jay.id, robin.id, rose.id].sort( ) );
  } );

  it( "only branches where species diverge", ( ) => {
    const layout = layoutPoster( [crow, jay, robin, rose] );
    // Life (crows vs. roses), Aves (corvids vs. robin), and Corvidae.
    // Animalia only has birds under it, and Plantae only the rose
    expect( layout.branches.map( branch => branch.id ).sort( ) )
      .toEqual( [LIFE, AVES, CORVIDAE].sort( ) );
    expect( layout.branches.find( branch => branch.isRoot )?.id ).toBe( LIFE );
  } );

  it( "roots the tree at the center", ( ) => {
    const layout = layoutPoster( [crow, jay, robin, rose] );
    const root = layout.branches.find( branch => branch.isRoot );
    expect( root ).toMatchObject( { x: 0, y: 0 } );
  } );

  it( "roots the tree at the group all the species share", ( ) => {
    const layout = layoutPoster( [crow, jay, robin] );
    const root = layout.branches.find( branch => branch.isRoot );
    expect( root ).toMatchObject( { id: AVES, x: 0, y: 0 } );
  } );

  it( "keeps stickers on the poster and outside the tree", ( ) => {
    const layout = layoutPoster( [crow, jay, robin, rose] );
    const treeReach = Math.max( ...layout.branches.map( b => Math.hypot( b.x, b.y ) ) );
    layout.leaves.forEach( leaf => {
      const distance = Math.hypot( leaf.x, leaf.y );
      expect( distance ).toBeGreaterThan( treeReach );
      expect( distance + leaf.diameter / 2 ).toBeLessThan( layout.size / 2 );
    } );
  } );

  it( "sizes stickers by how often the species is observed", ( ) => {
    const layout = layoutPoster( [crow, jay, robin, rose] );
    const diameter = ( id: number ) => layout.leaves
      .find( leaf => leaf.species.id === id )!.diameter;
    expect( diameter( crow.id ) ).toBe( MAX_DIAMETER );
    expect( diameter( rose.id ) ).toBe( MIN_DIAMETER );
    expect( diameter( jay.id ) ).toBeGreaterThan( diameter( robin.id ) );
  } );

  it( "draws an edge to every node but the root", ( ) => {
    const layout = layoutPoster( [crow, jay, robin, rose] );
    expect( layout.edges ).toHaveLength( layout.leaves.length + layout.branches.length - 1 );
  } );

  it( "colors groups of mixed iconic taxa neutrally", ( ) => {
    const layout = layoutPoster( [crow, jay, robin, rose] );
    expect( layout.branches.find( b => b.id === LIFE )?.color ).toBe( MIXED_COLOR );
    expect( layout.branches.find( b => b.id === AVES )?.color ).not.toBe( MIXED_COLOR );
  } );

  // Staggered rings: neighbors two apart share a ring, and next-door
  // neighbors are on different rings
  const expectNoOverlaps = ( many: PosterSpecies[] ) => {
    const { leaves } = layoutPoster( many );
    expect( leaves ).toHaveLength( many.length );
    [1, 2].forEach( apart => {
      leaves.forEach( ( leaf, i ) => {
        const next = leaves[( i + apart ) % leaves.length];
        const distance = Math.hypot( leaf.x - next.x, leaf.y - next.y );
        expect( distance ).toBeGreaterThanOrEqual( ( leaf.diameter + next.diameter ) / 2 );
      } );
    } );
  };

  it( "doesn't overlap stickers with a small one between two big ones", ( ) => {
    // Siblings that are all species stay in id order, so the sizes alternate
    expectNoOverlaps( Array.from( { length: 300 }, ( _, i ) => species(
      1000 + i,
      [LIFE, ANIMALIA, AVES, CORVIDAE],
      "Aves",
      alternatingCount( i ),
    ) ) );
  } );

  it( "doesn't overlap stickers of mixed sizes across many groups", ( ) => {
    expectNoOverlaps( Array.from( { length: 300 }, ( _, i ) => species(
      1000 + i,
      [LIFE, ANIMALIA, AVES, 2000 + ( i % 17 ), 3000 + ( i % 51 )],
      "Aves",
      1 + ( ( i * 37 ) % 900 ),
    ) ) );
  } );

  it( "names clades around the rim when there are several", ( ) => {
    const many = Array.from( { length: 40 }, ( _, i ) => species(
      1000 + i,
      [LIFE, ANIMALIA, AVES, 2000 + ( i % 4 )],
      "Aves",
    ) );
    const { clades } = layoutPoster( many );
    expect( clades.map( clade => clade.id ).sort( ) ).toEqual( [2000, 2001, 2002, 2003] );
  } );

  it( "keeps a species that's also another's ancestor as a sticker", ( ) => {
    const genus = species( CORVIDAE, [LIFE, ANIMALIA, AVES], "Aves" );
    const layout = layoutPoster( [crow, genus] );
    expect( layout.leaves.map( leaf => leaf.species.id ).sort( ) )
      .toEqual( [crow.id, CORVIDAE].sort( ) );
  } );
} );

describe( "stickerDiameter", ( ) => {
  it( "is the largest when every count is the same", ( ) => {
    expect( stickerDiameter( 5, 5, 5 ) ).toBe( MAX_DIAMETER );
  } );
} );
