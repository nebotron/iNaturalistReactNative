import { act, screen } from "@testing-library/react-native";
import ScaleBar from "components/SharedComponents/Map/ScaleBar";
import initI18next from "i18n/initI18next";
import React, { createRef, Profiler } from "react";
import type { Region } from "react-native-maps";
import { renderComponent } from "tests/helpers/render";

const region = {
  latitude: 40, longitude: -120, latitudeDelta: 0.1, longitudeDelta: 0.1,
};

describe( "ScaleBar", ( ) => {
  const drawn = jest.fn( );
  const moveTo = createRef<( r: Region ) => void>( );
  const element = ( mapWidth = 400 ) => (
    <Profiler id="scale" onRender={drawn}>
      <ScaleBar region={region} mapWidth={mapWidth} liveRegionRef={moveTo} />
    </Profiler>
  );
  const move = ( to: Partial<Region> ) => act( ( ) => moveTo.current?.( { ...region, ...to } ) );
  const label = ( ) => screen.getByText( /\d+ (ft|mi|m|km)/i ).props.children;

  beforeAll( async ( ) => {
    await initI18next( );
  } );
  beforeEach( ( ) => drawn.mockClear( ) );

  it( "isn't drawn again while the map is panned", ( ) => {
    renderComponent( element( ) );
    drawn.mockClear( );
    move( { longitude: -119 } );
    move( { longitude: -118, latitude: 40.001 } );
    expect( drawn ).not.toHaveBeenCalled( );
  } );

  it( "follows the map as it's zoomed, and back", ( ) => {
    renderComponent( element( ) );
    const before = label( );
    move( { longitudeDelta: 1 } );
    expect( label( ) ).not.toEqual( before );
    move( {} );
    expect( label( ) ).toEqual( before );
  } );

  it( "measures later moves against the map's new width", ( ) => {
    renderComponent( element( ) );
    const before = label( );
    renderComponent( element( 4000 ), screen.rerender );
    expect( label( ) ).not.toEqual( before );
    // The same scale as at first, on the wider map
    move( { longitudeDelta: 1 } );
    expect( label( ) ).toEqual( before );
  } );
} );
