import { AppState } from "react-native";
import performance from "react-native-performance";
import type Tracker from "sharedHelpers/startupPerformanceTracker";

const mockMarkSlowSpan = jest.fn( );
jest.mock( "sharedHelpers/powerProfile", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
  markSlowSpan: ( ...args: unknown[] ) => mockMarkSlowSpan( ...args ),
} ) );
jest.mock( "react-native-performance", ( ) => ( {
  __esModule: true,
  default: { getEntriesByName: jest.fn( ), now: jest.fn( ) },
} ) );

const LAUNCHED_AT = 5000;
const SCREEN = { targetScreen: "MyObservations", loggedIn: true } as const;

describe( "startupPerformanceTracker", ( ) => {
  let tracker: typeof Tracker;
  let changeAppState: ( state: "active" | "background" ) => void;

  beforeEach( ( ) => {
    mockMarkSlowSpan.mockClear( );
    jest.mocked( performance.getEntriesByName ).mockImplementation( name => (
      name === "nativeLaunchStart"
        ? [{ startTime: LAUNCHED_AT }] as ReturnType<typeof performance.getEntriesByName>
        : []
    ) );
    jest.mocked( performance.now ).mockReturnValue( LAUNCHED_AT + 2100 );
    const listen = jest.spyOn( AppState, "addEventListener" )
      .mockImplementation( ( _type, listener ) => {
        changeAppState = listener;
        return { remove: jest.fn( ) } as ReturnType<typeof AppState.addEventListener>;
      } );
    // One launch each: it only reports once
    const { constructor } = jest.requireActual( "sharedHelpers/startupPerformanceTracker" ).default;
    tracker = new constructor( );
    listen.mockRestore( );
  } );

  it( "has the profiler name what ran between launch and the screen responding", ( ) => {
    tracker.emitStartupTTI( SCREEN );
    tracker.emitStartupTTI( SCREEN );
    expect( mockMarkSlowSpan ).toHaveBeenCalledTimes( 1 );
    expect( mockMarkSlowSpan ).toHaveBeenCalledWith( "launch > MyObservations", 2100 );
  } );

  it( "doesn't when the app was in the background meanwhile", ( ) => {
    changeAppState( "background" );
    tracker.emitStartupTTI( SCREEN );
    expect( mockMarkSlowSpan ).not.toHaveBeenCalled( );
  } );
} );
