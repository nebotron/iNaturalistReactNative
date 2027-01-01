import { fireEvent, screen } from "@testing-library/react-native";
import TunableParams from "components/Settings/TunableParams";
import i18next from "i18next";
import React from "react";
import { renderComponent } from "tests/helpers/render";

const recentLabel = ( ) => i18next.t( "Tunable-audioIdRecentObsDays" );

describe( "TunableParams", ( ) => {
  it( "starts with every section collapsed", ( ) => {
    renderComponent( <TunableParams /> );
    expect( screen.getByText( i18next.t( "Tunable-section-audio" ) ) ).toBeVisible( );
    expect( screen.queryByText( recentLabel( ) ) ).toBeNull( );
  } );

  it( "expands and collapses a section when its header is pressed", ( ) => {
    renderComponent( <TunableParams /> );
    fireEvent.press( screen.getByTestId( "TunableParams.section.audio" ) );
    expect( screen.getByText( recentLabel( ) ) ).toBeVisible( );
    fireEvent.press( screen.getByTestId( "TunableParams.section.audio" ) );
    expect( screen.queryByText( recentLabel( ) ) ).toBeNull( );
  } );

  it( "shows only matching parameters while searching", async ( ) => {
    renderComponent( <TunableParams /> );
    fireEvent.changeText( screen.getByTestId( "TunableParams.search" ), recentLabel( ) );
    expect( await screen.findByText( recentLabel( ) ) ).toBeVisible( );
    expect( screen.queryByText( i18next.t( "Tunable-section-uploads" ) ) ).toBeNull( );
  } );

  it( "says when nothing matches", async ( ) => {
    renderComponent( <TunableParams /> );
    fireEvent.changeText( screen.getByTestId( "TunableParams.search" ), "zzzqqqxxx" );
    expect(
      await screen.findByText( i18next.t( "No-parameters-match-search" ) ),
    ).toBeVisible( );
  } );
} );
