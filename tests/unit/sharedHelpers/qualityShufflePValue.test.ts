import type { GearComparison } from "sharedHelpers/qualityShufflePValue";
import qualityShufflePValue from "sharedHelpers/qualityShufflePValue";

const vote = (
  firstPhoto: string,
  secondPhoto: string,
  winner: "first" | "second" = "first",
): GearComparison => ( { firstPhoto, secondPhoto, winner } );

const separatePairs = ( firstWins: number, secondWins: number ) => Array.from(
  { length: firstWins + secondWins },
  ( _, i ) => vote( `a${i}`, `b${i}`, i < firstWins
    ? "first"
    : "second" ),
);

describe( "qualityShufflePValue", ( ) => {
  it( "is 1 without votes, after one vote, and for an even split", ( ) => {
    expect( qualityShufflePValue( [] ) ).toBe( 1 );
    expect( qualityShufflePValue( separatePairs( 1, 0 ) ) ).toBe( 1 );
    expect( qualityShufflePValue( separatePairs( 5, 5 ) ) ).toBe( 1 );
  } );

  it( "matches the sign test when no photo is in two pairs", ( ) => {
    expect( qualityShufflePValue( separatePairs( 6, 0 ) ) ).toBeCloseTo( 2 / 64, 2 );
    expect( qualityShufflePValue( separatePairs( 8, 2 ) ) ).toBeCloseTo( 0.109, 1 );
  } );

  it( "doesn't count one good photo's many wins as separate evidence", ( ) => {
    const votes = Array.from( { length: 10 }, ( _, i ) => vote( "a", `b${i}` ) );
    // The chance that one photo is the best or the worst of 11
    expect( Math.abs( qualityShufflePValue( votes ) - 2 / 11 ) ).toBeLessThan( 0.015 );
  } );

  it( "counts several photos of one species from each setup as evidence", ( ) => {
    const votes = [0, 1, 2, 3].flatMap(
      i => [0, 1, 2, 3].map( j => vote( `a${i}`, `b${j}` ) ),
    );
    // 2 of the 70 ways to rank 4 photos against 4 separate them completely
    expect( Math.abs( qualityShufflePValue( votes ) - 2 / 70 ) ).toBeLessThan( 0.006 );
  } );

  it( "is the same whichever setup is listed first, and on every call", ( ) => {
    const votes = separatePairs( 9, 3 );
    const swapped = votes.map( v => ( {
      ...v,
      winner: v.winner === "first"
        ? "second" as const
        : "first" as const,
    } ) );
    expect( qualityShufflePValue( swapped ) ).toBe( qualityShufflePValue( votes ) );
  } );
} );
