import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import TaxonMapPreview from "components/TaxonDetails/TaxonMapPreview";
import React from "react";
import fetchSpeciesRange from "sharedHelpers/speciesRanges";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

const mockRange = {
  uri: "data:image/png;base64,AAAA",
  bounds: [[50, -110], [30, -125]],
};

jest.mock( "sharedHelpers/speciesRanges", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

jest.mock( "sharedHooks/useAuthenticatedQuery", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => ( {
    data: {
      total_results: 3,
      total_bounds: {
        swlat: 30, swlng: -125, nelat: 50, nelng: -110,
      },
    },
  } ) ),
} ) );

let nextTaxonId = 1;
const renderPreview = ( taxon = {} ) => {
  nextTaxonId += 1;
  renderComponent(
    <TaxonMapPreview taxon={{ id: nextTaxonId, rank_level: 10, ...taxon }} />,
  );
};
const overlays = ( ) => screen.root.findAll( node => node.props.image?.uri === mockRange.uri );

describe( "TaxonMapPreview", ( ) => {
  beforeEach( ( ) => {
    fetchSpeciesRange.mockReset( );
    fetchSpeciesRange.mockResolvedValue( mockRange );
    useStore.getState( ).layout.setShowPredictedRange( true );
  } );

  it( "shades the predicted range until it's switched off", async ( ) => {
    renderPreview( );
    const toggle = await screen.findByRole( "switch", { name: "Predicted range" } );
    expect( toggle ).toBeChecked( );
    expect( overlays( ).length ).toBeGreaterThan( 0 );
    fireEvent.press( toggle );
    expect( screen.getByRole( "switch", { name: "Predicted range" } ) ).not.toBeChecked( );
    expect( overlays( ) ).toHaveLength( 0 );
  } );

  it( "shows only the map for a species without a predicted range", async ( ) => {
    fetchSpeciesRange.mockResolvedValue( null );
    renderPreview( );
    await waitFor( ( ) => expect( fetchSpeciesRange ).toHaveBeenCalled( ) );
    expect( screen.getByTestId( "Map.MapView" ) ).toBeVisible( );
    expect( screen.queryByRole( "switch" ) ).toBeNull( );
    expect( overlays( ) ).toHaveLength( 0 );
  } );

  it( "doesn't look for the range of a genus", ( ) => {
    renderPreview( { rank_level: 20 } );
    expect( fetchSpeciesRange ).not.toHaveBeenCalled( );
  } );
} );
