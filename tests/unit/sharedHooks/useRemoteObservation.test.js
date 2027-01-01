import { renderHook } from "@testing-library/react-native";
import useAuthenticatedQuery from "sharedHooks/useAuthenticatedQuery";
import useRemoteObservation from "sharedHooks/useRemoteObservation";

jest.mock( "sharedHooks/useAuthenticatedQuery", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: ( ) => null,
} ) );

jest.mock( "providers/contexts", ( ) => ( {
  ...jest.requireActual( "providers/contexts" ),
  RealmContext: { useRealm: ( ) => null },
} ) );

const observation = { uuid: "some-uuid" };

const renderWith = ( isFetchedAfterMount, options ) => {
  useAuthenticatedQuery.mockReturnValue( { data: observation, isFetchedAfterMount } );
  return renderHook(
    ( ) => useRemoteObservation( observation.uuid, true, options ),
  ).result.current.remoteObservation;
};

describe( "useRemoteObservation", ( ) => {
  it( "returns cached results by default", ( ) => {
    expect( renderWith( false ) ).toBe( observation );
    expect( useAuthenticatedQuery.mock.lastCall[2].cacheFirst ).toBe( true );
  } );

  it( "leaves out cached results when only the latest will do", ( ) => {
    expect( renderWith( false, { latestOnly: true } ) ).toBeUndefined( );
    expect( useAuthenticatedQuery.mock.lastCall[2].cacheFirst ).toBe( false );
    expect( renderWith( true, { latestOnly: true } ) ).toBe( observation );
  } );
} );
