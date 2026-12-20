import { act, renderHook } from "@testing-library/react-native";
import useObsDetailsOpenStats
  from "components/ObsDetailsSharedComponents/hooks/useObsDetailsOpenStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: { extend: ( ) => ( { infoWithExtra: ( ...args ) => mockInfoWithExtra( ...args ) } ) },
} ) );

const remoteProps = {
  hasLocalObservation: false,
  hasRemoteObservation: false,
  hasPreloadedObservation: true,
  fetchRemoteObservationEnabled: true,
  fetchRemoteObservationFailed: false,
};

describe( "useObsDetailsOpenStats", ( ) => {
  beforeEach( ( ) => {
    jest.useFakeTimers( );
    mockInfoWithExtra.mockClear( );
  } );
  afterEach( ( ) => jest.useRealTimers( ) );

  it( "logs a slow open once the server's copy has arrived", ( ) => {
    const { rerender } = renderHook( props => useObsDetailsOpenStats( props ), {
      initialProps: remoteProps,
    } );
    act( ( ) => { jest.advanceTimersByTime( 1500 ); } );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );

    rerender( { ...remoteProps, hasRemoteObservation: true } );
    act( ( ) => { jest.runOnlyPendingTimers( ); } );

    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
    expect( mockInfoWithExtra ).toHaveBeenCalledWith( "perf_obsdetails", expect.objectContaining( {
      source: "preloaded",
      firstContentMs: 0,
      remoteMs: expect.any( Number ),
      remoteFetched: true,
    } ) );
    expect( mockInfoWithExtra.mock.calls[0][1].remoteMs ).toBeGreaterThanOrEqual( 1500 );

    rerender( { ...remoteProps, hasRemoteObservation: true, hasLocalObservation: true } );
    act( ( ) => { jest.runOnlyPendingTimers( ); } );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
  } );

  it( "logs nothing for a quick open", ( ) => {
    renderHook( ( ) => useObsDetailsOpenStats( {
      ...remoteProps,
      hasLocalObservation: true,
      fetchRemoteObservationEnabled: false,
    } ) );
    act( ( ) => { jest.runOnlyPendingTimers( ); } );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );
  } );
} );
