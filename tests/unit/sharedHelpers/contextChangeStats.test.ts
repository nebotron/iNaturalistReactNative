import { renderHook } from "@testing-library/react-native";
import {
  flushContextChangeStats,
  useContextChangeCount,
} from "sharedHelpers/contextChangeStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

describe( "contextChangeStats", ( ) => {
  beforeEach( ( ) => {
    flushContextChangeStats( );
    mockInfoWithExtra.mockClear( );
  } );

  it( "counts the mount apart from the values that follow it", ( ) => {
    const first = { a: 1 };
    const { rerender } = renderHook(
      ( { value } ) => useContextChangeCount( "Test", value ),
      { initialProps: { value: first } },
    );
    rerender( { value: first } );
    rerender( { value: { a: 1 } } );
    rerender( { value: { a: 1 } } );
    flushContextChangeStats( );
    expect( mockInfoWithExtra ).toHaveBeenCalledWith( "perf_ctx", expect.objectContaining( {
      changes: { Test: 2 },
      mounts: { Test: 1 },
    } ) );
  } );

  it( "logs nothing when no provider rendered", ( ) => {
    flushContextChangeStats( );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );
  } );

  it( "starts each window from zero", ( ) => {
    renderHook( ( ) => useContextChangeCount( "Test", {} ) );
    flushContextChangeStats( );
    mockInfoWithExtra.mockClear( );
    flushContextChangeStats( );
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );
  } );
} );
