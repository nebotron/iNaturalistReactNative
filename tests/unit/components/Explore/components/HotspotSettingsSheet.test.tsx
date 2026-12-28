import {
  act, fireEvent, render, screen,
} from "@testing-library/react-native";
import HotspotSettingsSheet from "components/Explore/components/HotspotSettingsSheet";
import initI18next from "i18n/initI18next";
import React from "react";
import useStore from "stores/useStore";

beforeAll( async ( ) => {
  await initI18next( );
} );

beforeEach( ( ) => {
  jest.useFakeTimers( );
} );

afterEach( ( ) => {
  jest.useRealTimers( );
} );

describe( "HotspotSettingsSheet", ( ) => {
  it( "saves edits and closes once, after animating out", ( ) => {
    const onPressClose = jest.fn( );
    render( <HotspotSettingsSheet onPressClose={onPressClose} /> );
    fireEvent.changeText( screen.getByLabelText( "Parking estimate (min)" ), "17" );

    const [backdrop, closeButton] = screen.getAllByLabelText( "Close" );
    fireEvent.press( closeButton );
    fireEvent.press( backdrop );
    expect( onPressClose ).not.toHaveBeenCalled( );

    act( ( ) => {
      jest.advanceTimersByTime( 1000 );
    } );
    expect( onPressClose ).toHaveBeenCalledTimes( 1 );
    expect( useStore.getState( ).layout.hotspotSettings.hotspotParkingMinutes ).toBe( 17 );
  } );
} );
