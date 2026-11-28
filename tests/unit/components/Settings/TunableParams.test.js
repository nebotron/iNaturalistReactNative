import { fireEvent, screen } from "@testing-library/react-native";
import TunableParams from "components/Settings/TunableParams";
import i18next from "i18next";
import React from "react";
import { renderComponent } from "tests/helpers/render";

jest.useFakeTimers( );

const fpsLabel = ( ) => i18next.t( "Tunable-aiCameraFps" );

describe( "TunableParams", ( ) => {
  it( "starts with every section collapsed", ( ) => {
    renderComponent( <TunableParams /> );
    expect( screen.getByText( i18next.t( "Tunable-section-ai" ) ) ).toBeVisible( );
    expect( screen.queryByText( fpsLabel( ) ) ).toBeNull( );
  } );

  it( "expands and collapses a section when its header is pressed", ( ) => {
    renderComponent( <TunableParams /> );
    fireEvent.press( screen.getByTestId( "TunableParams.section.ai" ) );
    expect( screen.getByText( fpsLabel( ) ) ).toBeVisible( );
    fireEvent.press( screen.getByTestId( "TunableParams.section.ai" ) );
    expect( screen.queryByText( fpsLabel( ) ) ).toBeNull( );
  } );

  it( "shows only matching parameters while searching", ( ) => {
    renderComponent( <TunableParams /> );
    fireEvent.changeText( screen.getByTestId( "TunableParams.search" ), fpsLabel( ) );
    jest.runOnlyPendingTimers( );
    expect( screen.getByText( fpsLabel( ) ) ).toBeVisible( );
    expect( screen.queryByText( i18next.t( "Tunable-section-uploads" ) ) ).toBeNull( );
  } );

  it( "says when nothing matches", ( ) => {
    renderComponent( <TunableParams /> );
    fireEvent.changeText( screen.getByTestId( "TunableParams.search" ), "zzzqqqxxx" );
    jest.runOnlyPendingTimers( );
    expect( screen.getByText( i18next.t( "No-parameters-match-search" ) ) ).toBeVisible( );
  } );
} );
