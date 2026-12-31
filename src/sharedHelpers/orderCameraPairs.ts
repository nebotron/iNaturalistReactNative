export interface PairToOrder {
  a: { photoUuid: string };
  b: { photoUuid: string };
}

export type PairResult = "a" | "b" | "same";

// Photos each photo beat, directly or through a chain of wins. "Similar" votes
// aren't followed, because small differences add up along a chain.
const findBeaten = <P extends PairToOrder>( pairs: P[], results: Map<P, PairResult> ) => {
  const wins = new Map<string, string[]>( );
  pairs.forEach( pair => {
    const result = results.get( pair );
    if ( !result || result === "same" ) return;
    const [winner, loser] = result === "a"
      ? [pair.a.photoUuid, pair.b.photoUuid]
      : [pair.b.photoUuid, pair.a.photoUuid];
    wins.set( winner, [...( wins.get( winner ) ?? [] ), loser] );
  } );
  const beaten = new Map<string, Set<string>>( );
  wins.forEach( ( losers, winner ) => {
    const reached = new Set( losers );
    // A Set's forEach also visits what's added during it
    reached.forEach( photo => {
      wins.get( photo )?.forEach( loser => reached.add( loser ) );
    } );
    beaten.set( winner, reached );
  } );
  return beaten;
};

// Repeatedly takes the pair whose photos have been compared least, counting the
// pairs already taken as compared. Ties keep the order of the pairs given.
const leastComparedFirst = <P extends PairToOrder>(
  pairs: P[],
  comparisons: Map<string, number>,
) => {
  const counts = new Map( comparisons );
  const countOf = ( photo: string ) => counts.get( photo ) ?? 0;
  const comparedCount = ( { a, b }: P ) => countOf( a.photoUuid ) + countOf( b.photoUuid );
  // Indexes of pairs by the count they had when last looked at. Counts only
  // grow, so a pair only ever moves to a later bucket.
  const buckets: number[][] = [];
  const put = ( index: number, count: number ) => {
    buckets[count] = buckets[count] ?? [];
    buckets[count].push( index );
  };
  pairs.forEach( ( pair, index ) => put( index, comparedCount( pair ) ) );
  const ordered: P[] = [];
  for ( let count = 0; count < buckets.length; count += 1 ) {
    ( buckets[count] ?? [] ).sort( ( x, y ) => x - y ).forEach( index => {
      const pair = pairs[index];
      const current = comparedCount( pair );
      if ( current > count ) {
        put( index, current );
        return;
      }
      ordered.push( pair );
      [pair.a, pair.b].forEach( ( { photoUuid } ) => {
        counts.set( photoUuid, countOf( photoUuid ) + 1 );
      } );
    } );
  }
  return ordered;
};

// Orders pairs so each vote adds the most new information: undecided pairs,
// least-compared photos first; then pairs whose winner follows from other votes
// (A beat B and B beat C, so A beats C); then pairs already voted on.
// Votes on any of allPairs count, even on pairs that aren't being shown.
const orderCameraPairs = <P extends PairToOrder>(
  allPairs: P[],
  shown: P[],
  resultOf: ( pair: P ) => PairResult | undefined,
): P[] => {
  const results = new Map<P, PairResult>( );
  const comparisons = new Map<string, number>( );
  allPairs.forEach( pair => {
    const result = resultOf( pair );
    if ( !result ) return;
    results.set( pair, result );
    [pair.a, pair.b].forEach( ( { photoUuid } ) => {
      comparisons.set( photoUuid, ( comparisons.get( photoUuid ) ?? 0 ) + 1 );
    } );
  } );
  const beaten = findBeaten( allPairs, results );
  const undecided: P[] = [];
  const implied: P[] = [];
  const decided: P[] = [];
  shown.forEach( pair => {
    if ( results.has( pair ) ) {
      decided.push( pair );
      return;
    }
    const aWins = !!beaten.get( pair.a.photoUuid )?.has( pair.b.photoUuid );
    const bWins = !!beaten.get( pair.b.photoUuid )?.has( pair.a.photoUuid );
    // Votes that contradict each other imply both, which settles nothing
    if ( aWins !== bWins ) implied.push( pair );
    else undecided.push( pair );
  } );
  return [...leastComparedFirst( undecided, comparisons ), ...implied, ...decided];
};

export default orderCameraPairs;
