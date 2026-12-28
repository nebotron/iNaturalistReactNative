import { closestSharedRank, sharedLineageIds } from "sharedHelpers/taxonRelationship";

const LEVELS: Record<number, number> = {
  48460: 100, 1: 70, 3: 50, 5067: 30, 27: 27, 5179: 20, 5112: 20, 47126: 70,
};
const levelOf = ( id: number ) => LEVELS[id];
const redTail = { id: 5212, ancestor_ids: [48460, 1, 3, 5067, 27, 5179, 5212] };
const redShoulder = { id: 5206, ancestor_ids: [48460, 1, 3, 5067, 27, 5179] };
const cooper = { id: 5115, ancestor_ids: [48460, 1, 3, 5067, 5112] };
const subfamilyMate = { id: 9, ancestor_ids: [48460, 1, 3, 5067, 27, 8] };
const oak = { id: 10, ancestor_ids: [48460, 47126, 10] };

describe( "closestSharedRank", ( ) => {
  it( "finds the finest main rank shared", ( ) => {
    expect( closestSharedRank( redTail, redShoulder, levelOf ) ).toBe( "genus" );
    expect( closestSharedRank( redTail, cooper, levelOf ) ).toBe( "family" );
    expect( closestSharedRank( redTail, subfamilyMate, levelOf ) ).toBe( "family" );
  } );

  it( "says nothing for different kingdoms, itself, or a taxon it's in", ( ) => {
    expect( closestSharedRank( redTail, oak, levelOf ) ).toBeNull( );
    expect( closestSharedRank( redTail, redTail, levelOf ) ).toBeNull( );
    expect( closestSharedRank(
      redTail,
      { id: 5179, ancestor_ids: [48460, 1, 3, 5067, 27] },
      levelOf,
    ) ).toBeNull( );
  } );

  it( "doesn't guess past a rank it doesn't know", ( ) => {
    expect( closestSharedRank(
      redTail,
      redShoulder,
      id => ( id === 5179
        ? undefined
        : levelOf( id ) ),
    ) ).toBeNull( );
  } );

  it( "lists shared taxa broadest first", ( ) => {
    expect( sharedLineageIds( redTail, cooper ) ).toEqual( [48460, 1, 3, 5067] );
  } );
} );
