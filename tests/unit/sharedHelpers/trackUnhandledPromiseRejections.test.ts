import trackUnhandledPromiseRejections from "sharedHelpers/trackUnhandledPromiseRejections";

const globals = global as { HermesInternal?: unknown };

describe( "trackUnhandledPromiseRejections", () => {
  const originalHermesInternal = globals.HermesInternal;

  afterEach( () => {
    if ( originalHermesInternal === undefined ) {
      delete globals.HermesInternal;
    } else {
      globals.HermesInternal = originalHermesInternal;
    }
  } );

  it( "does nothing and doesn't throw on an engine without HermesInternal", () => {
    delete globals.HermesInternal;
    expect( trackUnhandledPromiseRejections( jest.fn() ) ).toBe( false );
  } );

  it( "does nothing when Hermes has no rejection tracker", () => {
    globals.HermesInternal = {};
    expect( trackUnhandledPromiseRejections( jest.fn() ) ).toBe( false );
  } );

  it( "does nothing when the tracker isn't a function", () => {
    globals.HermesInternal = { enablePromiseRejectionTracker: true };
    expect( trackUnhandledPromiseRejections( jest.fn() ) ).toBe( false );
  } );

  it( "turns on the tracker and reports unhandled rejections", () => {
    const enablePromiseRejectionTracker = jest.fn();
    globals.HermesInternal = { enablePromiseRejectionTracker };
    const onUnhandled = jest.fn();

    expect( trackUnhandledPromiseRejections( onUnhandled ) ).toBe( true );
    expect( enablePromiseRejectionTracker ).toHaveBeenCalledWith(
      expect.objectContaining( { allRejections: true } ),
    );

    const error = new Error( "rejected" );
    enablePromiseRejectionTracker.mock.calls[0][0].onUnhandled( 7, error );
    expect( onUnhandled ).toHaveBeenCalledWith( error );
  } );
} );
