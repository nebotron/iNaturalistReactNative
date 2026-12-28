import { growBranch, layOutCladogram } from "components/CompareTaxa/cladogram";

const rowsFor = ( ...lineages: number[][] ) => layOutCladogram( growBranch( lineages ) );
const idsAndDepths = ( ...lineages: number[][] ) => rowsFor( ...lineages )
  .map( ( { branch, depth } ) => [branch.id, depth] );

describe( "cladogram", ( ) => {
  it( "nests each split and skips groups where nothing splits off", ( ) => {
    const rows = rowsFor( [1, 2, 3, 4, 10], [1, 2, 5, 11], [1, 2, 3, 4, 12] );
    expect( rows.map( ( { branch } ) => branch.id ) ).toEqual( [10, 4, 12, 2, 11] );
    expect( rows.map( ( { depth } ) => depth ) ).toEqual( [2, 1, 2, 0, 1] );
    expect( rows.map( ( { branch } ) => branch.passedIds ) ).toEqual( [[], [3], [], [1], [5]] );
  } );

  it( "joins each split to its branches and nothing else", ( ) => {
    const lines = rowsFor( [1, 3, 10], [1, 3, 11], [1, 12] ).map( row => row.lines );
    expect( lines ).toEqual( [
      [{ depth: 1, top: false, bottom: true }],
      [{ depth: 1, top: true, bottom: true }, { depth: 0, top: false, bottom: true }],
      [{ depth: 1, top: true, bottom: false }, { depth: 0, top: true, bottom: true }],
      [{ depth: 0, top: true, bottom: true }],
      [{ depth: 0, top: true, bottom: false }],
    ] );
  } );

  it( "keeps a split into more than two at one level", ( ) => {
    expect( idsAndDepths( [1, 10], [1, 11], [1, 12] ) )
      .toEqual( [[10, 1], [1, 0], [11, 1], [12, 1]] );
  } );

  it( "puts a compared taxon that contains another where their branches meet", ( ) => {
    const rows = rowsFor( [1, 2], [1, 2, 3, 10] );
    expect( rows.map( ( { branch } ) => [branch.id, branch.isCompared] ) )
      .toEqual( [[2, true], [10, true]] );
  } );

  it( "still joins taxa with no group in common", ( ) => {
    expect( idsAndDepths( [1, 10], [2, 20] ) ).toEqual( [[10, 1], [null, 0], [20, 1]] );
  } );
} );
