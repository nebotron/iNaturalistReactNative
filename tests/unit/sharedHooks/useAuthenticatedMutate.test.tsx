import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import handleError from "api/error";
import type { PropsWithChildren } from "react";
import React from "react";
import useAuthenticatedMutate from "sharedHooks/useAuthenticatedMutate";

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  getJWT: jest.fn( async ( ) => "a-token" ),
} ) );
jest.mock( "api/error", ( ) => ( {
  __esModule: true,
  default: jest.fn( error => { throw error; } ),
} ) );

const queryClient = new QueryClient( { defaultOptions: { mutations: { gcTime: 0 } } } );
const wrapper = ( { children }: PropsWithChildren ) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

describe( "useAuthenticatedMutate", ( ) => {
  it( "sends with the token, without drawing the caller again", async ( ) => {
    let finish: ( ) => void = ( ) => undefined;
    const send = jest.fn( ( _params: { uuid: string }, _opts: object ) => (
      new Promise<void>( resolve => { finish = resolve; } )
    ) );
    const draw = jest.fn( ( ) => useAuthenticatedMutate( send ) );
    const { result } = renderHook( draw, { wrapper } );

    act( ( ) => result.current( { uuid: "a" } ) );
    await waitFor( ( ) => expect( send ).toHaveBeenCalledWith(
      { uuid: "a" },
      { api_token: "a-token" },
    ) );
    await act( async ( ) => finish( ) );
    await waitFor( ( ) => expect( queryClient.getMutationCache( ).getAll( ) ).toEqual( [] ) );
    expect( draw ).toHaveBeenCalledTimes( 1 );
  } );

  it( "hands a failure to the API error handling", async ( ) => {
    const error = new Error( "no" );
    const { result } = renderHook(
      ( ) => useAuthenticatedMutate( ( ) => Promise.reject( error ) ),
      { wrapper },
    );
    act( ( ) => result.current( undefined ) );
    await waitFor( ( ) => expect( handleError ).toHaveBeenCalledWith( error ) );
  } );
} );
