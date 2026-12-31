import type { PairResult } from "sharedHelpers/orderCameraPairs";
import orderCameraPairs from "sharedHelpers/orderCameraPairs";

// "A1-B1" is a pair of photos A1 and B1
const order = (
  names: string[],
  votes: Record<string, PairResult> = {},
  shown = names,
) => {
  const pairs = names.map( name => {
    const [a, b] = name.split( "-" );
    return { name, a: { photoUuid: a }, b: { photoUuid: b } };
  } );
  return orderCameraPairs(
    pairs,
    pairs.filter( pair => shown.includes( pair.name ) ),
    pair => votes[pair.name],
  ).map( pair => pair.name );
};

describe( "orderCameraPairs", ( ) => {
  it( "puts implied pairs after undecided ones and before decided ones", ( ) => {
    expect( order(
      ["A-B", "B-C", "A-C", "A-D"],
      { "A-B": "a", "B-C": "a" },
    ) ).toEqual( ["A-D", "A-C", "A-B", "B-C"] );
  } );

  it( "follows long chains whichever side each winner is on", ( ) => {
    expect( order(
      ["A1-B2", "A1-B1", "B1-A2", "B2-A2", "A1-B3"],
      { "A1-B1": "a", "B1-A2": "a", "B2-A2": "b" },
    ) ).toEqual( ["A1-B3", "A1-B2", "A1-B1", "B1-A2", "B2-A2"] );
  } );

  it( "infers nothing from similar votes or a shared loser", ( ) => {
    expect( order( ["A-C", "D-E", "A-B", "B-C"], { "A-B": "a", "B-C": "same" } ) )
      .toEqual( ["D-E", "A-C", "A-B", "B-C"] );
    expect( order( ["A-C", "A-B", "B-C", "A-D", "D-C"], {
      "A-B": "a", "B-C": "b", "A-D": "same",
    } ).slice( 0, 2 ) ).toEqual( ["D-C", "A-C"] );
  } );

  it( "leaves a pair undecided when votes contradict each other", ( ) => {
    const votes: Record<string, PairResult> = {
      "A-B": "a", "B-C": "a", "C-D": "a", "D-A": "a",
    };
    // The implied A-E would come after A-C if A-C is undecided
    expect( order(
      ["B-E", "A-C", "A-B", "B-C", "C-D", "D-A", "A-E"],
      { ...votes, "B-E": "a" },
    ).slice( 0, 2 ) ).toEqual( ["A-C", "A-E"] );
  } );

  it( "spreads undecided pairs over photos instead of repeating one", ( ) => {
    expect( order( ["A1-B1", "A1-B2", "A2-B1", "A2-B2"] ) )
      .toEqual( ["A1-B1", "A2-B2", "A1-B2", "A2-B1"] );
  } );

  it( "puts photos with fewer votes first", ( ) => {
    expect( order( ["A1-B2", "A2-B3", "A1-B1"], { "A1-B1": "same" } ) )
      .toEqual( ["A2-B3", "A1-B2", "A1-B1"] );
  } );

  it( "uses votes on pairs that aren't shown", ( ) => {
    expect( order(
      ["A-C", "A-D", "A-B", "B-C"],
      { "A-B": "a", "B-C": "a" },
      ["A-C", "A-D"],
    ) ).toEqual( ["A-D", "A-C"] );
  } );

  it( "keeps every pair once when there are thousands", ( ) => {
    const names: string[] = [];
    for ( let i = 0; i < 70; i += 1 ) {
      for ( let j = 0; j < 70; j += 1 ) names.push( `A${i}-B${j}` );
    }
    const ordered = order( names );
    expect( ordered ).toHaveLength( names.length );
    expect( new Set( ordered ).size ).toBe( names.length );
    // The first 70 pairs use each photo once
    expect( new Set( ordered.slice( 0, 70 ).flatMap( n => n.split( "-" ) ) ).size ).toBe( 140 );
  } );
} );
