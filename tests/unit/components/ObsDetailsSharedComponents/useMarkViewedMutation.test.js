import { waitFor } from "@testing-library/react-native";
import useMarkViewedMutation
  from "components/ObsDetailsSharedComponents/hooks/useMarkViewedMutation";
import inatjs from "inaturalistjs";
import useStore from "stores/useStore";
import factory, { makeResponse } from "tests/factory";
import { queryClient, renderHookInApp } from "tests/helpers/render";

const mockUser = { id: 123, login: "viewer" };
jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: ( ) => mockUser,
} ) );
jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  getJWT: jest.fn( ( ) => Promise.resolve( "test-jwt" ) ),
  isLoggedIn: jest.fn( ( ) => Promise.resolve( true ) ),
} ) );
const mockMayHaveUnviewedUpdates = jest.fn( );
jest.mock( "sharedHooks/useUnviewedNotificationsCount", ( ) => ( {
  __esModule: true,
  mayHaveUnviewedUpdates: ( ...args ) => mockMayHaveUnviewedUpdates( ...args ),
} ) );

const view = async ( { local = null, mayHaveUnviewed } ) => {
  mockMayHaveUnviewedUpdates.mockReturnValue( mayHaveUnviewed );
  const remote = factory( "RemoteObservation" );
  const markViewedLocally = jest.fn( );
  const invalidate = jest.spyOn( queryClient, "invalidateQueries" );
  renderHookInApp( ( ) => useMarkViewedMutation( local, markViewedLocally, remote ) );
  await waitFor( ( ) => {
    expect( inatjs.observations.viewedUpdates ).toHaveBeenCalledTimes( 1 );
  } );
  await new Promise( resolve => { setTimeout( resolve, 20 ); } );
  const updatesInvalidated = invalidate.mock.calls.filter(
    ( [{ queryKey }] ) => queryKey[0] === "fetchObservationUpdates",
  ).length;
  invalidate.mockRestore( );
  return { markViewedLocally, updatesInvalidated };
};

describe( "useMarkViewedMutation", ( ) => {
  beforeEach( ( ) => {
    queryClient.clear( );
    inatjs.observations.viewedUpdates.mockReset( );
    inatjs.observations.viewedUpdates.mockResolvedValue( makeResponse( [] ) );
    useStore.setState( { observationMarkedAsViewedAt: null } );
  } );

  it( "marks an observation with nothing unread viewed without refreshing", async ( ) => {
    const { updatesInvalidated } = await view( { mayHaveUnviewed: false } );
    expect( updatesInvalidated ).toBe( 0 );
    expect( useStore.getState( ).observationMarkedAsViewedAt ).toBeNull( );
  } );

  it( "refreshes once when the observation could have something unread", async ( ) => {
    const { updatesInvalidated } = await view( { mayHaveUnviewed: true } );
    expect( updatesInvalidated ).toBe( 1 );
    expect( useStore.getState( ).observationMarkedAsViewedAt ).not.toBeNull( );
  } );

  it( "refreshes for an observation marked unread on this phone", async ( ) => {
    const local = {
      uuid: "local-uuid", comments_viewed: false, viewed: ( ) => false,
    };
    const { markViewedLocally, updatesInvalidated } = await view( {
      local, mayHaveUnviewed: false,
    } );
    expect( markViewedLocally ).toHaveBeenCalled( );
    expect( updatesInvalidated ).toBe( 1 );
  } );
} );
