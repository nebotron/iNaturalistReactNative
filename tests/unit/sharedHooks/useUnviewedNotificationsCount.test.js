import { act, waitFor } from "@testing-library/react-native";
import inatjs from "inaturalistjs";
import { AppState } from "react-native";
import {
  clearPersistedQueries,
  persistQueries,
  readPersistedQuery,
} from "sharedHelpers/persistedQueries";
import { getNotificationsFullQueryKey } from "sharedHooks/useInfiniteNotificationsScroll";
import useUnviewedNotificationsCount, {
  mayHaveUnviewedUpdates,
} from "sharedHooks/useUnviewedNotificationsCount";
import factory, { makeResponse } from "tests/factory";
import { queryClient, renderHookInApp } from "tests/helpers/render";

const mockUser = { id: 123, login: "notified" };

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: ( ) => mockUser,
} ) );

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  getJWT: jest.fn( ( ) => Promise.resolve( "test-jwt" ) ),
  isLoggedIn: jest.fn( ( ) => Promise.resolve( true ) ),
} ) );

const mockObservation = factory( "RemoteObservation", { user: mockUser } );
const mockComment = factory( "RemoteComment", { parent_id: mockObservation.id } );
const mockUpdate = {
  id: 1,
  comment: mockComment,
  comment_id: mockComment.id,
  notifier_type: "Comment",
  resource_uuid: mockObservation.uuid,
  viewed: false,
};

// The list asks for unviewed updates too, but fewer at a time
const isCountRequest = params => params.viewed === false && params.per_page === 200;

describe( "useUnviewedNotificationsCount with preload", ( ) => {
  let resolveList;
  let stopPersisting;

  beforeEach( ( ) => {
    queryClient.clear( );
    clearPersistedQueries( );
    resolveList = undefined;
    stopPersisting = persistQueries( queryClient, { writeDelayMs: 0 } );
    inatjs.observations.updates.mockImplementation( params => {
      if ( isCountRequest( params ) ) {
        return Promise.resolve( makeResponse( params.observations_by === "owner"
          ? [mockUpdate]
          : [] ) );
      }
      // Nothing in the other tab, nor anything already viewed in this one
      if ( params.observations_by === "following" || params.viewed === undefined ) {
        return Promise.resolve( makeResponse( [] ) );
      }
      return new Promise( resolve => {
        resolveList = ( ) => resolve( makeResponse( [mockUpdate] ) );
      } );
    } );
    inatjs.observations.fetch.mockResolvedValue( makeResponse( [mockObservation] ) );
  } );

  afterEach( ( ) => {
    inatjs.observations.viewedUpdates.mockReset( );
    // The preloaded list is kept for a day, and its timer would keep Jest running
    queryClient.clear( );
    stopPersisting( );
    inatjs.observations.updates.mockReset( );
    inatjs.observations.fetch.mockReset( );
  } );

  it( "reports a tab ready only once its notifications are loaded", async ( ) => {
    const { result } = renderHookInApp(
      ( ) => useUnviewedNotificationsCount( { preload: true } ),
    );
    await waitFor( ( ) => {
      expect( result.current.ownerUnviewedCount ).toEqual( 1 );
    } );
    await waitFor( ( ) => {
      expect( resolveList ).toBeDefined( );
    } );
    expect( result.current.ownerReady ).toBe( false );

    resolveList( );
    await waitFor( ( ) => {
      expect( result.current.ownerReady ).toBe( true );
    } );
    const cachedLists = queryClient.getQueriesData(
      { queryKey: ["useInfiniteNotificationsScroll"] },
    );
    const ownerList = cachedLists.find( ( [key] ) => key[1].includes( "owner" ) );
    expect( ownerList[1].pages[0][0].resource.uuid ).toEqual( mockObservation.uuid );
  } );

  it( "shows the tab ready straight away after a restart when nothing is new", async ( ) => {
    const view = renderHookInApp(
      ( ) => useUnviewedNotificationsCount( { preload: true } ),
    );
    await waitFor( ( ) => {
      expect( resolveList ).toBeDefined( );
    } );
    resolveList( );
    await waitFor( ( ) => {
      expect( view.result.current.ownerReady ).toBe( true );
    } );
    // Lets the write to disk, on a timer, happen
    await act( async ( ) => {
      await new Promise( resolve => { setTimeout( resolve, 10 ); } );
    } );
    view.unmount( );

    // Nothing in memory, only what was saved to disk
    queryClient.clear( );
    resolveList = undefined;
    const listRequests = ( ) => inatjs.observations.updates.mock.calls
      .filter( ( [params] ) => !isCountRequest( params ) && params.observations_by === "owner" );
    const requestsBefore = listRequests( ).length;

    const { result } = renderHookInApp(
      ( ) => useUnviewedNotificationsCount( { preload: true } ),
    );
    await waitFor( ( ) => {
      expect( result.current.ownerReady ).toBe( true );
    } );
    expect( listRequests( ) ).toHaveLength( requestsBefore );
    const saved = readPersistedQuery(
      getNotificationsFullQueryKey( { observations_by: "owner" }, mockUser ),
    );
    expect( saved.pages[0][0].resource.uuid ).toEqual( mockObservation.uuid );
  } );

  it( "knows which observations have nothing unviewed once both tabs are counted", async ( ) => {
    expect( mayHaveUnviewedUpdates( "other-uuid", 456 ) ).toBe( true );
    const { result } = renderHookInApp( ( ) => useUnviewedNotificationsCount( ) );
    await waitFor( ( ) => {
      expect( result.current.followingUnviewedCount ).toEqual( 0 );
    } );
    await waitFor( ( ) => {
      expect( mayHaveUnviewedUpdates( "other-uuid", mockUser.id ) ).toBe( false );
    } );
    expect( mayHaveUnviewedUpdates( mockObservation.uuid, mockUser.id ) ).toBe( true );
    expect( mayHaveUnviewedUpdates( "other-uuid", 456 ) ).toBe( true );
  } );

  it( "refreshes once however many places show the counts", async ( ) => {
    // React Native's jest setup already mocks this
    const listenersBefore = AppState.addEventListener.mock.calls.length;
    const ownerRequests = ( ) => inatjs.observations.updates.mock.calls
      .filter( ( [params] ) => isCountRequest( params ) && params.observations_by === "owner" )
      .length;
    const { result } = renderHookInApp( ( ) => [
      useUnviewedNotificationsCount( ),
      useUnviewedNotificationsCount( ),
      useUnviewedNotificationsCount( ),
    ] );
    await waitFor( ( ) => {
      expect( result.current[2].ownerUnviewedCount ).toEqual( 1 );
    } );
    const before = ownerRequests( );

    await act( async ( ) => {
      AppState.addEventListener.mock.calls.slice( listenersBefore )
        .filter( ( [type] ) => type === "change" )
        .forEach( ( [, listener] ) => listener( "active" ) );
      await new Promise( resolve => { setTimeout( resolve, 10 ); } );
    } );

    expect( ownerRequests( ) ).toBe( before + 1 );
  } );

  it( "leaves out and clears updates whose comment was deleted", async ( ) => {
    const orphanedObservation = factory( "RemoteObservation", { user: mockUser } );
    const orphanedUpdate = {
      id: 2,
      comment_id: 999,
      notifier_type: "Comment",
      resource_uuid: orphanedObservation.uuid,
      viewed: false,
    };
    // Shares an observation with an update the list shows
    const orphanedSibling = { ...orphanedUpdate, id: 3, resource_uuid: mockObservation.uuid };
    inatjs.observations.viewedUpdates.mockResolvedValue( {} );
    inatjs.observations.updates.mockImplementation( params => Promise.resolve( makeResponse(
      params.observations_by === "owner"
        ? [mockUpdate, orphanedUpdate, orphanedSibling]
        : [],
    ) ) );

    const { result } = renderHookInApp( ( ) => useUnviewedNotificationsCount( ) );
    await waitFor( ( ) => {
      expect( result.current.ownerUnviewedCount ).toEqual( 1 );
    } );
    await waitFor( ( ) => {
      expect( inatjs.observations.viewedUpdates ).toHaveBeenCalledWith(
        { id: orphanedObservation.uuid },
        expect.anything( ),
      );
    } );
    expect( inatjs.observations.viewedUpdates ).not.toHaveBeenCalledWith(
      { id: mockObservation.uuid },
      expect.anything( ),
    );
  } );
} );
