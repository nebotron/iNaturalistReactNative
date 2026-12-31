import watchForImportStall from "sharedHelpers/photoImportStall";

describe( "watchForImportStall", ( ) => {
  beforeEach( ( ) => jest.useFakeTimers( ) );
  afterEach( ( ) => jest.useRealTimers( ) );

  it( "doesn't report a slow import whose photos keep landing", ( ) => {
    const onStall = jest.fn( );
    const stall = watchForImportStall( onStall );
    for ( let i = 0; i < 10; i += 1 ) {
      jest.advanceTimersByTime( 20000 );
      stall.progressed( );
    }
    stall.stop( );
    jest.advanceTimersByTime( 60000 );
    expect( onStall ).not.toHaveBeenCalled( );
  } );

  it( "reports once when no photo lands for 30 s", ( ) => {
    const onStall = jest.fn( );
    const stall = watchForImportStall( onStall );
    stall.progressed( );
    jest.advanceTimersByTime( 29999 );
    expect( onStall ).not.toHaveBeenCalled( );
    jest.advanceTimersByTime( 1 );
    stall.progressed( );
    jest.advanceTimersByTime( 60000 );
    expect( onStall ).toHaveBeenCalledTimes( 1 );
  } );
} );
