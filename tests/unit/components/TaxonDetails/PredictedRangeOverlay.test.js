import { screen, waitFor } from "@testing-library/react-native";
import PredictedRangeOverlay from "components/TaxonDetails/PredictedRangeOverlay";
import React from "react";
import { fetchHabitatTiles, fetchSpeciesHabitat } from "sharedHelpers/speciesHabitats";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHelpers/speciesHabitats", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/speciesHabitats" ),
  fetchHabitatTiles: jest.fn( ),
  fetchSpeciesHabitat: jest.fn( ),
} ) );

const BOUNDS = [[50, -110], [30, -125]];
const RANGE = { uri: "range", bounds: BOUNDS, pixels: {} };
const TILES = [{ key: "a", uri: "tile", bounds: BOUNDS }];
const CLOSE = {
  latitude: 47.6, longitude: -122.3, latitudeDelta: 0.3, longitudeDelta: 0.2,
};
const WIDE = { ...CLOSE, latitudeDelta: 30, longitudeDelta: 20 };

let taxonId = 0;
const renderOverlay = region => renderComponent(
  <PredictedRangeOverlay range={RANGE} region={region} taxonId={taxonId} />,
);
const isDrawn = uri => screen.root.findAll( node => node.props.image?.uri === uri ).length > 0
  || screen.root.props.image?.uri === uri;

describe( "PredictedRangeOverlay", ( ) => {
  beforeEach( ( ) => {
    taxonId += 1;
    fetchSpeciesHabitat.mockReset( ).mockResolvedValue( { weights: [1] } );
    fetchHabitatTiles.mockReset( ).mockResolvedValue( TILES );
  } );

  it( "shades suitable habitat once zoomed in", async ( ) => {
    renderOverlay( CLOSE );
    expect( isDrawn( "range" ) ).toBe( true );
    await waitFor( ( ) => expect( isDrawn( "tile" ) ).toBe( true ) );
    expect( isDrawn( "range" ) ).toBe( false );
  } );

  it( "shades the whole range when zoomed out", async ( ) => {
    renderOverlay( WIDE );
    await waitFor( ( ) => expect( fetchSpeciesHabitat ).toHaveBeenCalled( ) );
    expect( isDrawn( "range" ) ).toBe( true );
    expect( fetchHabitatTiles ).not.toHaveBeenCalled( );
  } );

  it( "shades the whole range of a species whose habitat isn't known", async ( ) => {
    fetchSpeciesHabitat.mockResolvedValue( null );
    renderOverlay( CLOSE );
    await waitFor( ( ) => expect( fetchSpeciesHabitat ).toHaveBeenCalled( ) );
    expect( isDrawn( "range" ) ).toBe( true );
    expect( fetchHabitatTiles ).not.toHaveBeenCalled( );
  } );
} );
