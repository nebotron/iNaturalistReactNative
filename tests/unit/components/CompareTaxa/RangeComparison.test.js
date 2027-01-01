import { fireEvent, screen } from "@testing-library/react-native";
import { boundsAround } from "components/CompareTaxa/fetchComparedRanges";
import RangeComparison from "components/CompareTaxa/RangeComparison";
import initI18next from "i18n/initI18next";
import inatjs from "inaturalistjs";
import React from "react";
import { queryClient, renderComponent } from "tests/helpers/render";

const HAWK = { id: 1, name: "Hawk" };
const GENUS = { id: 3, name: "Buteo" };

const boundsById = {
  1: {
    swlat: 30, swlng: -125, nelat: 50, nelng: -110,
  },
  3: {
    swlat: -10, swlng: -100, nelat: 20, nelng: -80,
  },
};

const tileUrl = id => screen
  .queryByTestId( `RangeComparison.observations.${id}` )?.props.urlTemplate;

describe( "RangeComparison", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  beforeEach( ( ) => {
    queryClient.clear( );
    inatjs.observations.search.mockImplementation( async params => ( {
      results: [], total_results: 3, total_bounds: boundsById[params.taxon_id],
    } ) );
  } );

  it( "shows each taxon's observations in its own color, and hides one when tapped", async ( ) => {
    renderComponent( <RangeComparison taxa={[HAWK, GENUS]} /> );
    const hawk = await screen.findByRole( "switch", { name: "Hawk" } );
    const color = /color=%23[0-9a-f]{6}$/;
    expect( tileUrl( 1 ) ).toContain( "taxon_id=1&verifiable=true" );
    expect( tileUrl( 3 ) ).toContain( "taxon_id=3&verifiable=true" );
    expect( tileUrl( 1 ).match( color )[0] ).not.toBe( tileUrl( 3 ).match( color )[0] );

    fireEvent.press( hawk );
    expect( screen.getByRole( "switch", { name: "Hawk" } ) ).not.toBeChecked( );
    expect( tileUrl( 1 ) ).toBeUndefined( );
    expect( tileUrl( 3 ) ).toBeDefined( );
    fireEvent.press( screen.getByRole( "switch", { name: "Hawk" } ) );
    expect( tileUrl( 1 ) ).toBeDefined( );
  } );

  it( "opens on an area that has all of them in it", async ( ) => {
    renderComponent( <RangeComparison taxa={[HAWK, GENUS]} /> );
    const { initialRegion } = ( await screen.findByTestId( "Map.MapView" ) ).props;
    expect( initialRegion.latitude ).toBeCloseTo( 20 );
    expect( initialRegion.longitude ).toBeCloseTo( -102.5 );
  } );

  it( "marks the observation it was opened from, and opens around it", async ( ) => {
    renderComponent(
      <RangeComparison observation={{ latitude: 41, longitude: -90 }} taxa={[HAWK, GENUS]} />,
    );
    const map = await screen.findByTestId( "Map.MapView" );
    expect( map.props.initialRegion ).toMatchObject( { latitude: 41, longitude: -90 } );
    expect( screen.getByTestId( "Map.LocationIndicator" ) ).toBeVisible( );
  } );

  it( "marks nothing for an observation without a location", async ( ) => {
    renderComponent( <RangeComparison observation={{}} taxa={[HAWK, GENUS]} /> );
    const { initialRegion } = ( await screen.findByTestId( "Map.MapView" ) ).props;
    expect( initialRegion.latitude ).toBeCloseTo( 20 );
    expect( screen.queryByTestId( "Map.LocationIndicator" ) ).toBeNull( );
  } );

  it( "takes the whole width of the map if one of several crosses the date line", ( ) => {
    const crossing = {
      swlat: 0, swlng: 170, nelat: 10, nelng: -170,
    };
    const other = {
      swlat: -5, swlng: 10, nelat: 5, nelng: 20,
    };
    expect( boundsAround( [crossing] ) ).toEqual( crossing );
    expect( boundsAround( [crossing, other] ) ).toEqual( {
      swlat: -5, swlng: -180, nelat: 10, nelng: 180,
    } );
  } );
} );
