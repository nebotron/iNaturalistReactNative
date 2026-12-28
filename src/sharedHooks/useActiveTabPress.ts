import type { NavigationProp, ParamListBase } from "@react-navigation/native";
import { NavigationContext } from "@react-navigation/native";
import { useContext, useEffect } from "react";

// Calls back when the user taps the button of the bottom tab this component is in while
// the tab already shows its first screen. CustomTabBarContainer emits the event. Does
// nothing outside the bottom tabs, or outside navigation altogether, so shared
// components can use it anywhere (useScrollToTop from React Navigation throws there).
const useActiveTabPress = ( onPress: ( ) => void ) => {
  const navigation = useContext( NavigationContext );

  useEffect( ( ) => {
    let current: NavigationProp<ParamListBase> | undefined = navigation;
    while ( current && current.getState?.( )?.type !== "tab" ) {
      current = current.getParent?.( );
    }
    // tabPress is only typed on tab navigators' own navigation props
    return ( current as NavigationProp<
      ParamListBase, string, undefined, ReturnType<typeof current.getState>,
      object, { tabPress: { data: undefined } }
    > | undefined )?.addListener( "tabPress", onPress );
  }, [navigation, onPress] );
};

export default useActiveTabPress;
