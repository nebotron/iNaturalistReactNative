import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import { initialMyObservationsState, myObsScrollKey } from "stores/createMyObservationsSlice";
import useStore from "stores/useStore";

const EXPLORE_KEY = "explore:species:{}";
const update = changes => useStore.getState( ).updateMyObservations(
  previous => ( { ...previous, ...changes } ),
);
const offsets = ( ) => useStore.getState( ).listScrollOffsets;

describe( "My Observations scroll offsets", ( ) => {
  beforeEach( ( ) => {
    useStore.setState( {
      myObservations: initialMyObservationsState,
      listScrollOffsets: {
        [myObsScrollKey( "grid" )]: 480,
        [myObsScrollKey( "list" )]: 120,
        [EXPLORE_KEY]: 300,
      },
    } );
  } );

  it( "forgets every view's offset on reset, but not Explore's", ( ) => {
    useStore.getState( ).resetMyObsOffsetToRestore( );
    expect( offsets( ) ).toEqual( { [EXPLORE_KEY]: 300 } );
  } );

  it( "starts a different search at the top", ( ) => {
    update( { searchedTaxon: { id: 1, name: "Aves" } } );
    expect( offsets( ) ).toEqual( { [EXPLORE_KEY]: 300 } );
  } );

  it( "starts a different order at the top", ( ) => {
    update( { observationsSort: OBSERVATIONS_SORT.MOST_FAVED } );
    expect( offsets( ) ).toEqual( { [EXPLORE_KEY]: 300 } );
  } );

  it( "keeps the offsets when only the species order changes", ( ) => {
    update( { speciesSort: "other" } );
    expect( offsets( )[myObsScrollKey( "grid" )] ).toBe( 480 );
  } );
} );
