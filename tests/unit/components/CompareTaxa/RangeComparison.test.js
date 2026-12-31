import { fireEvent, screen, within } from "@testing-library/react-native";
import { boundsAround } from "components/CompareTaxa/fetchComparedRanges";
import RangeComparison from "components/CompareTaxa/RangeComparison";
import initI18next from "i18n/initI18next";
import inatjs from "inaturalistjs";
import React from "react";
import fetchSpeciesRange from "sharedHelpers/speciesRanges";
import { queryClient, renderComponent } from "tests/helpers/render";

jest.mock( "sharedHelpers/speciesRanges", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

const HAWK = { id: 1, name: "Hawk", rankLevel: 10 };
const OWL = { id: 2, name: "Owl", rankLevel: 10 };
const GENUS = { id: 3, name: "Buteo", rankLevel: 20 };

const overlays = ( ) => screen.root
  .findAll( node => typeof node.type === "string" && node.props.image?.uri )
  .map( node => node.props.image.uri );

describe( "RangeComparison", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  beforeEach( ( ) => {
    queryClient.clear( );
    fetchSpeciesRange.mockReset( ).mockImplementation( async ( id, color ) => ( {
      uri: `range${id}`, color, bounds: [[50, -110], [30, -125]], pixels: {},
    } ) );
    inatjs.observations.search.mockResolvedValue( {
      results: [],
      total_results: 3,
      total_bounds: {
        swlat: -10, swlng: -100, nelat: 20, nelng: -80,
      },
    } );
  } );

  it( "shades each species' range in its own color, and hides one when tapped", async ( ) => {
    renderComponent( <RangeComparison taxa={[HAWK, OWL]} /> );
    const hawk = await screen.findByRole( "switch", { name: "Hawk" } );
    expect( overlays( ) ).toEqual( ["range1", "range2"] );
    const [[, hawkColor], [, owlColor]] = fetchSpeciesRange.mock.calls;
    expect( hawkColor ).not.toEqual( owlColor );

    fireEvent.press( hawk );
    expect( screen.getByRole( "switch", { name: "Hawk" } ) ).not.toBeChecked( );
    expect( overlays( ) ).toEqual( ["range2"] );
    fireEvent.press( screen.getByRole( "switch", { name: "Hawk" } ) );
    expect( overlays( ) ).toEqual( ["range1", "range2"] );
  } );

  it( "shows observations of taxa without a predicted range", async ( ) => {
    fetchSpeciesRange.mockImplementation( async ( ) => null );
    renderComponent( <RangeComparison taxa={[HAWK, GENUS]} /> );
    const map = within( await screen.findByTestId( "RangeComparison" ) );
    const tiles = await map.findByTestId( "RangeComparison.observations.3" );
    expect( tiles.props.urlTemplate ).toMatch( /taxon_id=3&verifiable=true&color=%23[0-9a-f]{6}$/ );
    expect( map.getByTestId( "RangeComparison.observations.1" ) ).toBeVisible( );
    expect( fetchSpeciesRange ).toHaveBeenCalledTimes( 1 );
    expect( screen.queryByText( /model predicts/ ) ).toBeNull( );
  } );

  it( "opens on an area that has all of them in it", async ( ) => {
    renderComponent( <RangeComparison taxa={[HAWK, GENUS]} /> );
    const { initialRegion } = ( await screen.findByTestId( "Map.MapView" ) ).props;
    expect( initialRegion.latitude ).toBeCloseTo( 20 );
    expect( initialRegion.longitude ).toBeCloseTo( -102.5 );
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
