import { useNavigationState, useRoute } from "@react-navigation/native";
import { useCallback, useRef } from "react";

interface StackRoute {
  key: string;
  name: string;
  params?: object;
}

const sameRoutes = ( a: StackRoute[], b: StackRoute[] ) => a.length === b.length
  && a.every( ( { key, name, params }, i ) => (
    key === b[i].key && name === b[i].name && params === b[i].params
  ) );

// The screens of this stack up to and including the one this is used in, oldest
// first. The same array until one of those changes, so that a screen using this
// isn't drawn again each time another opens or closes on top of it.
const useRoutesToHere = ( ): StackRoute[] => {
  const ownRoute = useRoute( );
  const held = useRef<StackRoute[] | null>( null );

  return useNavigationState( useCallback( state => {
    const all: StackRoute[] = state.routes;
    const ownIndex = all.findIndex( ( { key } ) => key === ownRoute.key );
    // Gone from the stack but still on its way off screen: nothing to update
    if ( ownIndex < 0 && held.current ) return held.current;
    // While a screen is first drawn, the stack is still the one it's being
    // opened on, without it
    const routes = ownIndex < 0
      ? [...all, ownRoute]
      : all.slice( 0, ownIndex + 1 );
    if ( !held.current || !sameRoutes( held.current, routes ) ) held.current = routes;
    return held.current;
  }, [ownRoute] ) );
};

export default useRoutesToHere;
