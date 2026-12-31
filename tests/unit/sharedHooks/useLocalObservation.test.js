import { renderHook } from "@testing-library/react-native";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useLocalObservation from "sharedHooks/useLocalObservation";
import factory from "tests/factory";

jest.mock( "providers/contexts", ( ) => ( {
  ...jest.requireActual( "providers/contexts" ),
  RealmContext: {
    ...jest.requireActual( "providers/contexts" ).RealmContext,
    useRealm: ( ) => global.realm,
  },
} ) );

const markViewed = viewed => {
  const observation = factory( "LocalObservation", viewed );
  safeRealmWrite( global.realm, ( ) => {
    global.realm.create( "Observation", observation );
  }, "creating an observation in useLocalObservation test" );
  const { result } = renderHook( ( ) => useLocalObservation( observation.uuid ) );
  const beginTransaction = jest.spyOn( global.realm, "beginTransaction" );
  result.current.markViewedLocally( );
  const writes = beginTransaction.mock.calls.length;
  beginTransaction.mockRestore( );
  return { saved: global.realm.objectForPrimaryKey( "Observation", observation.uuid ), writes };
};

describe( "useLocalObservation markViewedLocally", ( ) => {
  it.each( [
    { comments_viewed: false, identifications_viewed: false },
    { comments_viewed: true, identifications_viewed: false },
    { comments_viewed: null, identifications_viewed: true },
  ] )( "marks an observation with %j viewed", viewed => {
    const { saved, writes } = markViewed( viewed );
    expect( writes ).toBe( 1 );
    expect( saved.comments_viewed ).toBe( true );
    expect( saved.identifications_viewed ).toBe( true );
  } );

  it( "writes nothing for one already viewed", ( ) => {
    expect( markViewed( { comments_viewed: true, identifications_viewed: true } ).writes )
      .toBe( 0 );
  } );
} );
