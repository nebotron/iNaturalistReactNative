import { useQueryClient } from "@tanstack/react-query";
import noop from "lodash/noop";
import { useCallback, useRef } from "react";

import type { MutationFunction } from "./useAuthenticatedMutation";
import { authenticatedMutationOptions } from "./useAuthenticatedMutation";

// useAuthenticatedMutation's mutate alone, for a screen that sends a request and
// moves on. That hook draws the component again as the request starts and as it
// finishes, whether or not the component shows either.
const useAuthenticatedMutate = <Response, Variables>(
  mutationFunction: MutationFunction<Response, Variables>,
) => {
  const queryClient = useQueryClient( );
  const functionRef = useRef( mutationFunction );
  functionRef.current = mutationFunction;

  return useCallback( ( variables: Variables ) => {
    queryClient
      .getMutationCache( )
      .build( queryClient, queryClient.defaultMutationOptions(
        authenticatedMutationOptions( functionRef.current ),
      ) )
      .execute( variables )
      // Already handled by the options' onError
      .catch( noop );
  }, [queryClient] );
};

export default useAuthenticatedMutate;
