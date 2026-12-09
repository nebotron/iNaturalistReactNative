import * as React from "react";
import { useContextChangeCount } from "sharedHelpers/contextChangeStats";

interface StackHostContextValue {
  hasBottomTabBar: boolean;
}

const StackHostContext = React.createContext<StackHostContextValue>( {
  hasBottomTabBar: false,
} );

interface StackHostProviderProps extends React.PropsWithChildren {
  value: StackHostContextValue;
}

export const StackHostProvider = ( {
  children,
  value,
}: StackHostProviderProps ) => {
  useContextChangeCount( value.hasBottomTabBar
    ? "StackHost.tabs"
    : "StackHost.noTabs", value );
  return <StackHostContext value={value}>{children}</StackHostContext>;
};

export function useStackHost( ): StackHostContextValue {
  const context = React.useContext( StackHostContext );
  // Pattern from https://kentcdodds.com/blog/how-to-use-react-context-effectively
  if ( context === undefined ) {
    throw new Error( "useStackHost must be used within an StackHostProvider" );
  }
  return context;
}
