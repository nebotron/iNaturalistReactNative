import { useInfiniteQuery } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react-native";
import useMarkViewedMutation
  from "components/ObsDetailsSharedComponents/hooks/useMarkViewedMutation";
import inatjs from "inaturalistjs";
import markUpdatesViewedOnce from "sharedHelpers/markUpdatesViewedOnce";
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
  ...jest.requireActual( "sharedHooks/useUnviewedNotificationsCount" ),
  mayHaveUnviewedUpdates: ( ...args ) => mockMayHaveUnviewedUpdates( ...args ),
} ) );

const view = async ( {
  local = null, mayHaveUnviewed, remote = factory( "RemoteObservation" ),
} ) => {
  mockMayHaveUnviewedUpdates.mockReturnValue( mayHaveUnviewed );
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

  it( "marks it viewed in a notifications list on screen without refetching it", async ( ) => {
    const remote = factory( "RemoteObservation" );
    const queryKey = [
      "useInfiniteNotificationsScroll", JSON.stringify( { observations_by: "owner" } ),
    ];
    const fetchList = jest.fn( async ( ) => [
      { id: 1, resource_uuid: remote.uuid, viewed: false },
      { id: 2, resource_uuid: "another", viewed: false },
    ] );
    renderHookInApp( ( ) => useInfiniteQuery( {
      queryKey, queryFn: fetchList, initialPageParam: 1, getNextPageParam: ( ) => undefined,
    } ) );
    await waitFor( ( ) => expect( queryClient.getQueryData( queryKey ) ).toBeDefined( ) );

    await view( { mayHaveUnviewed: true, remote } );

    expect( fetchList ).toHaveBeenCalledTimes( 1 );
    expect( queryClient.getQueryData( queryKey ).pages[0].map( n => n.viewed ) )
      .toEqual( [true, false] );
    expect( queryClient.getQueryState( queryKey ).isInvalidated ).toBe( true );
  } );

  it( "leaves the request and the count to a notification tapped just before", async ( ) => {
    const remote = factory( "RemoteObservation" );
    const tap = markUpdatesViewedOnce( { id: remote.uuid }, { api_token: "test-jwt" } );
    const { updatesInvalidated } = await view( { mayHaveUnviewed: true, remote } );
    await expect( tap ).resolves.toBe( true );
    expect( inatjs.observations.viewedUpdates ).toHaveBeenCalledTimes( 1 );
    expect( updatesInvalidated ).toBe( 1 );
    expect( useStore.getState( ).observationMarkedAsViewedAt ).toBeNull( );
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
