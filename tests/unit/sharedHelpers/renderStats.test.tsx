"use no memo";

import type * as ReactModule from "react";
import type * as TestRenderer from "react-test-renderer";
import type * as RenderStats from "sharedHelpers/renderStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );
jest.mock( "sharedHelpers/memoryWatermark", ( ) => ( { memoryScreen: ( ) => "ObsEdit" } ) );

type SetNumber = ( value: number ) => void;

// Loaded afresh, as a renderer looks for the hook only when it loads
const load = ( ) => {
  let modules = {} as {
    React: typeof ReactModule;
    renderer: typeof TestRenderer;
    stats: typeof RenderStats;
  };
  delete ( global as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: object } )
    .__REACT_DEVTOOLS_GLOBAL_HOOK__;
  jest.isolateModules( ( ) => {
    const stats = jest.requireActual( "sharedHelpers/renderStats" );
    modules = {
      stats,
      React: jest.requireActual( "react" ),
      renderer: jest.requireActual( "react-test-renderer" ),
    };
  } );
  return modules;
};

describe( "renderStats", ( ) => {
  it( "charges what each update renders to the component that set it off", ( ) => {
    const { React, renderer, stats } = load( );
    const { act } = renderer;
    const Shade = React.createContext( 0 );
    let setCount: SetNumber = ( ) => undefined;
    let setShade: SetNumber = ( ) => undefined;

    const Leaf = ( ) => null;
    const Still = React.memo( ( ) => <Leaf /> );
    const Counter = ( ) => {
      const [count, set] = React.useState( 0 );
      setCount = set;
      return (
        <>
          <Leaf />
          <Still />
          {count > 9 && <Leaf />}
        </>
      );
    };
    const Reader = ( ) => {
      React.useContext( Shade );
      return <Leaf />;
    };
    const Shader = ( { children }: { children: ReactModule.ReactNode } ) => {
      const [shade, set] = React.useState( 0 );
      setShade = set;
      return <Shade.Provider value={shade}>{children}</Shade.Provider>;
    };
    const App = ( ) => (
      <Shader>
        <Counter />
        <Reader />
      </Shader>
    );

    stats.startRenderStats( );
    act( ( ) => { renderer.create( <App /> ); } );
    // Every tenth update is looked at: the tenth, then the twentieth
    [1, 2, 3, 4, 5, 6, 7, 8, 10].forEach( count => act( ( ) => setCount( count ) ) );
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].forEach( shade => act( ( ) => setShade( shade ) ) );
    stats.flushRenderStats( );

    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
    const [message, summary] = mockInfoWithExtra.mock.calls[0];
    expect( message ).toBe( "perf_render" );
    expect( summary ).toMatchObject( { walked: 2, cutShort: 0 } );
    expect( JSON.parse( summary.updatesByScreen ) ).toEqual( { ObsEdit: 20 } );
    expect( JSON.parse( summary.starters ) ).toEqual( {
      "Shader > Counter": { n: 1, rendered: 2, mounted: 1 },
      // Itself, and the reader of its context with what's under that
      "App > Shader": { n: 1, rendered: 3, mounted: 0 },
    } );
  } );

  it( "leaves DevTools' own hook alone", ( ) => {
    const devTools = { supportsFiber: true };
    const globals = global as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: object };
    globals.__REACT_DEVTOOLS_GLOBAL_HOOK__ = devTools;
    jest.isolateModules( ( ) => { jest.requireActual( "sharedHelpers/reactCommitHook" ); } );
    expect( globals.__REACT_DEVTOOLS_GLOBAL_HOOK__ ).toBe( devTools );
    delete globals.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  } );
} );
