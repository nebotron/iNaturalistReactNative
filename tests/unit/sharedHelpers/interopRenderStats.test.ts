import type * as Stats from "sharedHelpers/interopRenderStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

const View = { displayName: "View" };
const Text = { displayName: "Text" };
const classNameConfig = [{ source: "className" }];

let flushInteropRenderStats: typeof Stats.flushInteropRenderStats;
let recordInteropRender: typeof Stats.recordInteropRender;

describe( "interopRenderStats", ( ) => {
  beforeEach( ( ) => {
    jest.isolateModules( ( ) => {
      ( { flushInteropRenderStats, recordInteropRender } = jest.requireActual<typeof Stats>(
        "sharedHelpers/interopRenderStats",
      ) );
    } );
    mockInfoWithExtra.mockClear( );
  } );

  it( "counts renders by component and className", ( ) => {
    recordInteropRender( View, classNameConfig, { className: "flex-1" } );
    recordInteropRender( View, classNameConfig, { className: "flex-1" } );
    recordInteropRender( View, classNameConfig, { style: { flex: 1 } } );
    recordInteropRender( Text, classNameConfig, null );
    flushInteropRenderStats( );

    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
    const [message, extra] = mockInfoWithExtra.mock.calls[0];
    expect( message ).toBe( "perf_interop" );
    expect( extra.renders ).toBe( 4 );
    expect( extra.withoutClassName ).toBe( 2 );
    expect( JSON.parse( extra.byComponent ) ).toEqual( { View: 3, Text: 1 } );
    expect( JSON.parse( extra.byClassName ) ).toEqual( {
      "View flex-1": 2,
      "View -": 1,
      "Text -": 1,
    } );
  } );

  it( "reads the className from any of the component's sources", ( ) => {
    recordInteropRender(
      View,
      [{ source: "className" }, { source: "contentContainerClassName" }],
      { contentContainerClassName: "p-4" },
    );
    flushInteropRenderStats( );
    expect( JSON.parse( mockInfoWithExtra.mock.calls[0][1].byClassName ) )
      .toEqual( { "View p-4": 1 } );
  } );

  it( "lumps classNames past the limit together", ( ) => {
    for ( let i = 0; i < 60; i += 1 ) {
      recordInteropRender( View, classNameConfig, { className: `w-${i}` } );
    }
    flushInteropRenderStats( );
    const [, extra] = mockInfoWithExtra.mock.calls[0];
    expect( extra.renders ).toBe( 60 );
    expect( JSON.parse( extra.byClassName )["View (other)"] ).toBe( 10 );
  } );

  it( "logs on its own once the interval has passed, then starts over", ( ) => {
    const start = Date.now( );
    flushInteropRenderStats( start );
    recordInteropRender( View, classNameConfig, {}, start + 1000 );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );
    recordInteropRender( View, classNameConfig, {}, start + 11 * 60 * 1000 );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
    expect( mockInfoWithExtra.mock.calls[0][1].renders ).toBe( 2 );
    flushInteropRenderStats( );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
  } );
} );
