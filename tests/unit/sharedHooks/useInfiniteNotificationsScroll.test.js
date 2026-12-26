import { act, waitFor } from "@testing-library/react-native";
import inatjs from "inaturalistjs";
import useInfiniteNotificationsScroll, {
  fetchNotificationsPage,
  getNextNotificationsPageParam,
} from "sharedHooks/useInfiniteNotificationsScroll";
import { makeResponse } from "tests/factory";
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

const PARAMS = { observations_by: "following" };
const OPTS = { api_token: "test-jwt" };

// Newest first, as the server returns them
const makeUpdates = ( count, isViewed ) => Array.from( { length: count }, ( _, i ) => ( {
  id: i + 1,
  comment: { id: i + 1 },
  resource_uuid: `uuid-${i + 1}`,
  viewed: isViewed( i + 1 ),
} ) );

const serve = updates => {
  inatjs.observations.updates.mockImplementation( params => {
    const matching = updates.filter( u => params.viewed !== false || !u.viewed );
    const start = ( params.page - 1 ) * params.per_page;
    return Promise.resolve( makeResponse(
      matching.slice( start, start + params.per_page ).map( u => ( { ...u } ) ),
    ) );
  } );
};

const fetchAllPages = async ( ) => {
  const pages = [];
  let cursor;
  do {
    // eslint-disable-next-line no-await-in-loop
    const page = await fetchNotificationsPage( PARAMS, cursor, OPTS, {}, mockUser.id );
    pages.push( page );
    cursor = getNextNotificationsPageParam( page );
  } while ( cursor );
  return pages;
};

describe( "useInfiniteNotificationsScroll", ( ) => {
  beforeEach( ( ) => {
    queryClient.clear( );
    inatjs.observations.fetch.mockResolvedValue( makeResponse( [] ) );
  } );

  afterEach( ( ) => {
    queryClient.clear( );
    inatjs.observations.updates.mockReset( );
    inatjs.observations.fetch.mockReset( );
  } );

  it( "puts an old unviewed notification first without scrolling", async ( ) => {
    serve( makeUpdates( 100, id => id !== 95 ) );
    const { result } = renderHookInApp( ( ) => useInfiniteNotificationsScroll( PARAMS ) );
    await waitFor( ( ) => {
      expect( result.current.notifications.length ).toBeGreaterThan( 1 );
    } );
    expect( result.current.notifications.slice( 0, 3 ).map( n => n.id ) ).toEqual( [95, 1, 2] );

    await act( async ( ) => { await result.current.fetchNextPage( ); } );
    await waitFor( ( ) => {
      expect( result.current.notifications.length ).toBeGreaterThan( 31 );
    } );
    expect( result.current.notifications.slice( 0, 3 ).map( n => n.id ) ).toEqual( [95, 1, 2] );
  } );

  it( "loads every unviewed notification before any viewed one, each once", async ( ) => {
    // More unviewed than fit in one request, mixed in with viewed ones
    const updates = makeUpdates( 130, id => id % 2 === 0 );
    serve( updates );
    const loaded = ( await fetchAllPages( ) ).flat( );
    expect( loaded.map( n => n.id ) ).toEqual( [
      ...updates.filter( u => !u.viewed ),
      ...updates.filter( u => u.viewed ),
    ].map( u => u.id ) );
  } );

  it.each( [
    ["nothing", 0, ( ) => true],
    ["only viewed", 60, ( ) => true],
    ["only unviewed", 60, ( ) => false],
  ] )( "loads everything when there is %s", async ( _, count, isViewed ) => {
    serve( makeUpdates( count, isViewed ) );
    expect( ( await fetchAllPages( ) ).flat( ) ).toHaveLength( count );
  } );

  it( "starts over from a page number saved by an earlier version", async ( ) => {
    serve( makeUpdates( 40, id => id !== 35 ) );
    const page = await fetchNotificationsPage( PARAMS, 1, OPTS, {}, mockUser.id );
    expect( page[0].id ).toBe( 35 );
  } );
} );
