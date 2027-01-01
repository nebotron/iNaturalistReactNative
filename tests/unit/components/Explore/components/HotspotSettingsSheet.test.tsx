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

  it( "turns the heatmap on and off, without changing the search's settings", ( ) => {
    render( <HotspotSettingsSheet onPressClose={jest.fn( )} /> );
    const { hotspotSettings } = useStore.getState( ).layout;
    const heatmapSwitch = screen.getByTestId( "HotspotSettingsSheet.heatmap" );
    expect( heatmapSwitch ).not.toBeChecked( );
    fireEvent.press( heatmapSwitch );
    expect( heatmapSwitch ).toBeChecked( );
    expect( useStore.getState( ).layout.isHotspotHeatmapShown ).toBe( true );
    expect( useStore.getState( ).layout.hotspotSettings ).toBe( hotspotSettings );
    fireEvent.press( heatmapSwitch );
    expect( useStore.getState( ).layout.isHotspotHeatmapShown ).toBe( false );
  } );

  it( "saves the mode picked", ( ) => {
    render( <HotspotSettingsSheet onPressClose={jest.fn( )} /> );
    expect( useStore.getState( ).layout.hotspotSettings.hotspotMode ).toBe( "none" );
    expect( screen.getAllByTestId( /^HotspotSettingsSheet.mode.[a-zA-Z]+$/ ) ).toHaveLength( 2 );
    fireEvent.press( screen.getByText( "Actual and predicted species" ) );
    fireEvent.press( screen.getAllByLabelText( "Close" )[1] );
    act( ( ) => {
      jest.advanceTimersByTime( 1000 );
    } );
    expect( useStore.getState( ).layout.hotspotSettings.hotspotMode ).toBe( "model" );
  } );
} );
