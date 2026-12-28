import { markObservationUpdatesViewed } from "api/observations";
import markUpdatesViewedOnce from "sharedHelpers/markUpdatesViewedOnce";

jest.mock( "api/observations", ( ) => ( { markObservationUpdatesViewed: jest.fn( ) } ) );

const mockSend = markObservationUpdatesViewed as jest.Mock;
const opts = { api_token: "jwt" };

describe( "markUpdatesViewedOnce", ( ) => {
  beforeEach( ( ) => {
    jest.useFakeTimers( );
    mockSend.mockReset( );
    mockSend.mockResolvedValue( {} );
  } );
  afterEach( ( ) => jest.useRealTimers( ) );

  it( "shares one request between two callers", async ( ) => {
    const sent = await Promise.all( [
      markUpdatesViewedOnce( { id: "shared" }, opts ),
      markUpdatesViewedOnce( { id: "shared" }, opts ),
    ] );
    expect( sent ).toEqual( [true, false] );
    expect( mockSend ).toHaveBeenCalledTimes( 1 );
  } );

  it( "sends its own when the shared request fails", async ( ) => {
    mockSend.mockRejectedValueOnce( new Error( "Network request failed" ) );
    const first = markUpdatesViewedOnce( { id: "failing" }, opts );
    const second = markUpdatesViewedOnce( { id: "failing" }, opts );
    await expect( first ).rejects.toThrow( "Network request failed" );
    await expect( second ).resolves.toBe( true );
    expect( mockSend ).toHaveBeenCalledTimes( 2 );
  } );

  it( "sends again for other observations and for later visits", async ( ) => {
    await markUpdatesViewedOnce( { id: "a" }, opts );
    await markUpdatesViewedOnce( { id: "b" }, opts );
    expect( mockSend ).toHaveBeenCalledTimes( 2 );
    jest.advanceTimersByTime( 11 * 1000 );
    await expect( markUpdatesViewedOnce( { id: "a" }, opts ) ).resolves.toBe( true );
    expect( mockSend ).toHaveBeenCalledTimes( 3 );
  } );
} );
