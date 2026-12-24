import handleError, {
  INatApiError,
  INatApiTooManyRequestsError,
  INatApiUnauthorizedError,
} from "api/error";

type HandleErrorArg = Parameters<typeof handleError>[0];

const abortError = ( ) => {
  const error = new Error( "Aborted" );
  error.name = "AbortError";
  return error as HandleErrorArg;
};

const statusError = ( status: number ) => Object.assign(
  new Error( "" ),
  { status },
) as unknown as HandleErrorArg;

describe( "handleError", ( ) => {
  // reactQueryRetry passes throw: false and doesn't await the result, so any
  // rejection is an unhandled one
  describe( "with throw: false", ( ) => {
    it( "resolves with an error that has no response, as an aborted fetch", async ( ) => {
      const error = abortError( );
      await expect( handleError( error, { throw: false } ) ).resolves.toBe( error );
    } );

    it( "resolves with an INatApiError already made from a response", async ( ) => {
      const error = new INatApiError( { errors: [] }, 422 );
      await expect(
        handleError( error as unknown as HandleErrorArg, { throw: false } ),
      ).resolves.toBe( error );
    } );

    it( "resolves with a 429 error when there's no response", async ( ) => {
      await expect( handleError( statusError( 429 ), { throw: false } ) )
        .resolves.toBeInstanceOf( INatApiTooManyRequestsError );
    } );

    it( "resolves with a 401 error when there's no response", async ( ) => {
      await expect( handleError( statusError( 401 ), { throw: false } ) )
        .resolves.toBeInstanceOf( INatApiUnauthorizedError );
    } );
  } );

  it( "rejects with an error that has no response by default", async ( ) => {
    const error = abortError( );
    await expect( handleError( error ) ).rejects.toBe( error );
  } );
} );
