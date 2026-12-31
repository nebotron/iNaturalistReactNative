// One decided vote between a photo from each of two gear setups
export interface GearComparison {
  firstPhoto: string;
  secondPhoto: string;
  winner: "first" | "second";
}

const MAX_SHUFFLES = 10_000;
const MIN_SHUFFLES = 1_000;
// Photos and comparisons visited per call, so many votes can't stall the UI
const MAX_STEPS = 500_000;

// Park-Miller generator. A fixed seed gives the same votes the same p value
// every time the screen renders.
const MODULUS = 2_147_483_647;
const nextRandom = ( state: number ) => ( state * 48_271 ) % MODULUS;

// How often a gap in wins at least this large would come up if gear made no
// difference: every photo gets a random quality, and the better photo wins each
// of the pairs that were voted on. A photo keeps its quality in all its pairs,
// so one good photo winning many times isn't mistaken for many good photos.
const qualityShufflePValue = ( comparisons: GearComparison[] ): number => {
  if ( comparisons.length === 0 ) return 1;
  const indexes = new Map<string, number>( );
  const indexOf = ( photo: string ) => {
    const index = indexes.get( photo ) ?? indexes.size;
    indexes.set( photo, index );
    return index;
  };
  const firsts = comparisons.map( c => indexOf( c.firstPhoto ) );
  const seconds = comparisons.map( c => indexOf( c.secondPhoto ) );
  const gap = Math.abs( comparisons.reduce(
    ( sum, c ) => sum + ( c.winner === "first"
      ? 1
      : -1 ),
    0,
  ) );

  const shuffles = Math.max( MIN_SHUFFLES, Math.min(
    MAX_SHUFFLES,
    Math.floor( MAX_STEPS / ( comparisons.length + indexes.size ) ),
  ) );
  const qualities = new Array<number>( indexes.size ).fill( 0 );
  let state = 20_261_231;
  let asLarge = 0;
  for ( let shuffle = 0; shuffle < shuffles; shuffle += 1 ) {
    for ( let i = 0; i < qualities.length; i += 1 ) {
      state = nextRandom( state );
      qualities[i] = state;
    }
    let shuffledGap = 0;
    for ( let i = 0; i < firsts.length; i += 1 ) {
      shuffledGap += qualities[firsts[i]] > qualities[seconds[i]]
        ? 1
        : -1;
    }
    if ( Math.abs( shuffledGap ) >= gap ) asLarge += 1;
  }
  // Counting the real votes as one of the shuffles keeps this above zero
  return ( asLarge + 1 ) / ( shuffles + 1 );
};

export default qualityShufflePValue;
