import { NavigationContainer, StackActions } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { act, render } from "@testing-library/react-native";
import React from "react";
import useLastScreen from "sharedHooks/useLastScreen";
import useRoutesToHere from "sharedHooks/useRoutesToHere";

jest.unmock( "@react-navigation/native" );
jest.unmock( "@react-navigation/native-stack" );

interface Navigation { dispatch: ( action: object ) => void }

const Stack = createNativeStackNavigator( );

// What each render of each screen was given
let renders: Record<string, { names: string[]; last?: string }[]> = {};
let navigation: Navigation;

const makeScreen = ( name: string ) => {
  const Screen = ( { navigation: nav }: { navigation: Navigation } ) => {
    const names = useRoutesToHere( ).map( route => route.name );
    const last = useLastScreen( );
    renders[name] = [...( renders[name] ?? [] ), { names, last }];
    navigation = nav;
    return null;
  };
  return Screen;
};
const First = makeScreen( "First" );
const Second = makeScreen( "Second" );
const Third = makeScreen( "Third" );

const dispatch = ( action: object ) => act( async ( ) => navigation.dispatch( action ) );

const openSecond = async ( ) => {
  renders = {};
  render(
    <NavigationContainer>
      <Stack.Navigator>
        <Stack.Screen name="First" component={First} />
        <Stack.Screen name="Second" component={Second} />
        <Stack.Screen name="Third" component={Third} />
      </Stack.Navigator>
    </NavigationContainer>,
  );
  await dispatch( StackActions.push( "Second" ) );
};

describe( "useRoutesToHere", ( ) => {
  it( "gives a screen the ones it was opened from, and itself", async ( ) => {
    await openSecond( );
    // Right from the first time each is drawn, so each is drawn once
    expect( renders.First ).toEqual( [{ names: ["First"], last: undefined }] );
    expect( renders.Second ).toEqual( [{ names: ["First", "Second"], last: "First" }] );
  } );

  it( "doesn't draw a screen again as others open and close on top", async ( ) => {
    await openSecond( );
    const before = { first: renders.First.length, second: renders.Second.length };
    const secondNavigation = navigation;
    await dispatch( StackActions.push( "Third" ) );
    expect( renders.Third.at( -1 ) ).toEqual( {
      names: ["First", "Second", "Third"], last: "Second",
    } );
    await dispatch( StackActions.pop( ) );
    navigation = secondNavigation;
    await dispatch( StackActions.push( "Second" ) );
    expect( renders.First ).toHaveLength( before.first );
    // One more, which is the new screen's own
    expect( renders.Second ).toHaveLength( before.second + 1 );
    expect( renders.Second.at( -1 )?.names ).toEqual( ["First", "Second", "Second"] );
  } );

  it( "follows a change to the screens underneath", async ( ) => {
    await openSecond( );
    await act( async ( ) => navigation.dispatch( ( ( state: {
      routes: { name: string }[];
    } ) => ( {
      type: "RESET",
      payload: {
        ...state,
        routes: [{ ...state.routes[0], params: { changed: true } }, state.routes[1]],
      },
    } ) ) as unknown as object ) );
    expect( renders.Second ).toHaveLength( 2 );
    expect( renders.Second.at( -1 )?.names ).toEqual( ["First", "Second"] );
  } );
} );
