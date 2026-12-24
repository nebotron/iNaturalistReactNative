import { renderHook } from "@testing-library/react-native";
import useMemoWhileFocused from "sharedHooks/useMemoWhileFocused";

let mockIsFocused = true;

jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useIsFocused: ( ) => mockIsFocused,
} ) );

const renderCounting = ( ) => {
  const compute = jest.fn( input => input.map( n => n * 2 ) );
  const utils = renderHook(
    ( { input } ) => useMemoWhileFocused( ( ) => compute( input ), [input] ),
    { initialProps: { input: [1] } },
  );
  return { compute, ...utils };
};

describe( "useMemoWhileFocused", ( ) => {
  beforeEach( ( ) => {
    mockIsFocused = true;
  } );

  it( "recomputes on screen only when its inputs change", ( ) => {
    const { compute, result, rerender } = renderCounting( );
    expect( compute ).toHaveBeenCalledTimes( 1 );

    const input = [3];
    rerender( { input } );
    rerender( { input } );
    expect( compute ).toHaveBeenCalledTimes( 2 );
    expect( result.current ).toEqual( [6] );
  } );

  it( "keeps what it had while the screen is out of sight", ( ) => {
    const { compute, result, rerender } = renderCounting( );

    mockIsFocused = false;
    rerender( { input: [2] } );
    rerender( { input: [3] } );

    expect( compute ).toHaveBeenCalledTimes( 1 );
    expect( result.current ).toEqual( [2] );
  } );

  it( "catches up once when the screen is focused again", ( ) => {
    const { compute, result, rerender } = renderCounting( );

    mockIsFocused = false;
    rerender( { input: [2] } );
    rerender( { input: [3] } );
    mockIsFocused = true;
    rerender( { input: [3] } );

    expect( compute ).toHaveBeenCalledTimes( 2 );
    expect( result.current ).toEqual( [6] );
  } );

  it( "does not recompute on focus when nothing changed while away", ( ) => {
    const input = [1];
    const compute = jest.fn( value => value );
    const { rerender } = renderHook(
      ( { value } ) => useMemoWhileFocused( ( ) => compute( value ), [value] ),
      { initialProps: { value: input } },
    );

    mockIsFocused = false;
    rerender( { value: input } );
    mockIsFocused = true;
    rerender( { value: input } );

    expect( compute ).toHaveBeenCalledTimes( 1 );
  } );
} );
