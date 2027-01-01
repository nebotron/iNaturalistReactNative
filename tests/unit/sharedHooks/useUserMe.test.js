import { renderHook } from "@testing-library/react-native";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useUserMe from "sharedHooks/useUserMe";

let mockRemoteUser;
jest.mock( "sharedHooks", ( ) => ( {
  useAuthenticatedQuery: ( ) => ( { data: mockRemoteUser, dataUpdatedAt: 1 } ),
  useCurrentUser: ( ) => ( { id: 1 } ),
} ) );

jest.mock( "providers/contexts", ( ) => {
  const originalModule = jest.requireActual( "providers/contexts" );
  return {
    ...originalModule,
    RealmContext: { ...originalModule.RealmContext, useRealm: ( ) => global.realm },
  };
} );

jest.mock( "sharedHelpers/tracking", ( ) => ( {
  setFirebaseDataCollectionEnabled: jest.fn( ),
} ) );

const savedUser = ( ) => global.realm.objectForPrimaryKey( "User", 1 );

describe( "useUserMe", ( ) => {
  let beginTransaction;

  beforeEach( ( ) => {
    safeRealmWrite( global.realm, ( ) => {
      global.realm.create( "User", {
        id: 1,
        login: "user",
        signedIn: true,
        prefers_common_names: false,
        identifications_count: 3,
        observations_count: 5,
      }, "modified" );
    }, "saving user in useUserMe test" );
    beginTransaction = jest.spyOn( global.realm, "beginTransaction" );
  } );

  afterEach( ( ) => {
    beginTransaction.mockRestore( );
    safeRealmWrite( global.realm, ( ) => {
      global.realm.delete( savedUser( ) );
    }, "deleting user in useUserMe test" );
  } );

  it( "saves the signed-in user's counts, and nothing else", ( ) => {
    mockRemoteUser = {
      id: 1, prefers_common_names: true, identifications_count: 4, observations_count: 6,
    };
    renderHook( ( ) => useUserMe( {} ) );
    expect( savedUser( ).identifications_count ).toBe( 4 );
    expect( savedUser( ).observations_count ).toBe( 6 );
    expect( savedUser( ).prefers_common_names ).toBe( false );
  } );

  it.each( [
    ["they're the same", { id: 1, identifications_count: 3, observations_count: 5 }],
    ["there are none", { id: 1 }],
    ["they're someone else's", { id: 2, identifications_count: 4, observations_count: 6 }],
  ] )( "writes nothing when %s", ( _reason, remoteUser ) => {
    mockRemoteUser = remoteUser;
    renderHook( ( ) => useUserMe( {} ) );
    expect( beginTransaction ).not.toHaveBeenCalled( );
  } );
} );
