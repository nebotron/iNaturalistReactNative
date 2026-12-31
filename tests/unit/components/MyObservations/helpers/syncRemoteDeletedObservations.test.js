import { checkForDeletedObservations } from "api/observations";
import syncRemoteDeletedObservations
  from "components/MyObservations/helpers/syncRemoteDeletedObservations";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import factory from "tests/factory";

jest.mock( "api/observations", ( ) => ( { checkForDeletedObservations: jest.fn( ) } ) );
jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  getJWT: jest.fn( ( ) => Promise.resolve( "test-jwt" ) ),
} ) );

const saveObservation = id => {
  const observation = factory( "LocalObservation", { id } );
  safeRealmWrite( global.realm, ( ) => {
    global.realm.create( "Observation", observation );
  }, "creating an observation in syncRemoteDeletedObservations test" );
  return observation.uuid;
};

describe( "syncRemoteDeletedObservations", ( ) => {
  it( "removes deleted observations, then writes nothing for the same ones", async ( ) => {
    const deleted = saveObservation( 910001 );
    const kept = saveObservation( 910002 );
    checkForDeletedObservations.mockResolvedValue( { results: [910001, 910003] } );
    await syncRemoteDeletedObservations( global.realm );
    expect( global.realm.objectForPrimaryKey( "Observation", deleted ) ).toBeNull( );
    expect( global.realm.objectForPrimaryKey( "Observation", kept ) ).not.toBeNull( );

    const beginTransaction = jest.spyOn( global.realm, "beginTransaction" );
    await syncRemoteDeletedObservations( global.realm );
    expect( beginTransaction ).not.toHaveBeenCalled( );
    beginTransaction.mockRestore( );
  } );
} );
