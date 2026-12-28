import { superFavedIds } from "stores/createSuperFavesSlice";
import useStore from "stores/useStore";

describe( "createSuperFavesSlice", ( ) => {
  beforeEach( ( ) => {
    useStore.setState( { superFaves: {} } );
  } );

  it( "adds a super-fave, then fills in its server id without resetting when it was made", ( ) => {
    useStore.getState( ).setSuperFave( "a" );
    const { superFavedAt } = useStore.getState( ).superFaves.a;
    expect( useStore.getState( ).superFaves.a.id ).toBeUndefined( );

    useStore.getState( ).setSuperFave( "a", 12 );
    expect( useStore.getState( ).superFaves.a ).toEqual( { id: 12, superFavedAt } );
  } );

  it( "keeps a known id when set again without one", ( ) => {
    useStore.getState( ).setSuperFave( "a", 12 );
    useStore.getState( ).setSuperFave( "a", null );
    expect( useStore.getState( ).superFaves.a.id ).toBe( 12 );
  } );

  it( "clears a super-fave", ( ) => {
    useStore.getState( ).setSuperFave( "a", 12 );
    useStore.getState( ).clearSuperFave( "a" );
    expect( useStore.getState( ).superFaves ).toEqual( {} );
  } );

  it( "lists server ids oldest first, skipping ones not uploaded yet", ( ) => {
    expect( superFavedIds( {
      b: { id: 2, superFavedAt: 20 },
      a: { id: 1, superFavedAt: 10 },
      c: { superFavedAt: 5 },
    } ) ).toEqual( [1, 2] );
  } );
} );
