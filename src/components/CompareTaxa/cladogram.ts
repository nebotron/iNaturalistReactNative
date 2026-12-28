export interface CladogramBranch {
  // The group at the split, or the compared taxon at the tip. Null when the compared taxa
  // have no group in common
  id: number | null;
  // What's between the previous split and this, broadest first
  passedIds: number[];
  // Whether it's one of the compared taxa. One that contains others has children too
  isCompared: boolean;
  children: CladogramBranch[];
}

export interface CladogramLine {
  // The depth of the split this vertical line belongs to
  depth: number;
  // Which halves of the row it runs through
  top: boolean;
  bottom: boolean;
}

export interface CladogramRow {
  branch: CladogramBranch;
  depth: number;
  lines: CladogramLine[];
}

// Lineages are ids from the root down to each compared taxon. Groups where nothing splits off
// don't get a branch of their own
export function growBranch( lineages: number[][], start = 0 ): CladogramBranch {
  const [first] = lineages;
  const sharedLength = first.findIndex(
    ( id, index ) => lineages.some( lineage => lineage[index] !== id ),
  );
  const end = sharedLength === -1
    ? first.length
    : sharedLength;
  // One that ends sooner than the others is itself a point on their branch
  const continuing = lineages.filter( lineage => lineage.length > end );

  const lineagesByNextId = new Map<number, number[][]>( );
  continuing.forEach( lineage => {
    const siblings = lineagesByNextId.get( lineage[end] );
    if ( siblings ) siblings.push( lineage );
    else lineagesByNextId.set( lineage[end], [lineage] );
  } );
  return {
    id: end > start
      ? first[end - 1]
      : null,
    passedIds: first.slice( start, Math.max( start, end - 1 ) ),
    isCompared: continuing.length < lineages.length,
    children: [...lineagesByNextId.values( )].map( group => growBranch( group, end ) ),
  };
}

// The rows to draw, top to bottom. A split gets a row between its children's, where nothing
// else is drawn to the right of it, so its name always has room
export function layOutCladogram( root: CladogramBranch ): CladogramRow[] {
  const rows: CladogramRow[] = [];
  const add = ( branch: CladogramBranch, depth: number ): number => {
    const middle = Math.floor( branch.children.length / 2 );
    const connected = branch.children.slice( 0, middle ).map( child => add( child, depth + 1 ) );
    const ownIndex = rows.length;
    rows.push( { branch, depth, lines: [] } );
    connected.push( ownIndex );
    branch.children.slice( middle ).forEach( child => connected.push( add( child, depth + 1 ) ) );
    const from = connected[0];
    const to = connected[connected.length - 1];
    if ( from < to ) {
      for ( let i = from; i <= to; i += 1 ) {
        rows[i].lines.push( { depth, top: i > from, bottom: i < to } );
      }
    }
    return ownIndex;
  };
  add( root, 0 );
  return rows;
}
