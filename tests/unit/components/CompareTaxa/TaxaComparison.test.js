import { fireEvent, screen } from "@testing-library/react-native";
import TaxaComparison from "components/CompareTaxa/TaxaComparison";
import initI18next from "i18n/initI18next";
import inatjs from "inaturalistjs";
import React from "react";
import { makeResponse } from "tests/factory";
import { queryClient, renderComponent } from "tests/helpers/render";

const taxon = ( id, name, rank, rankLevel, ancestorIds ) => ( {
  id, name, rank, rank_level: rankLevel, ancestor_ids: ancestorIds,
} );

const TAXA = [
  taxon( 1, "Animalia", "kingdom", 70, [] ),
  taxon( 5067, "Accipitridae", "family", 30, [1] ),
  taxon( 27, "Buteoninae", "subfamily", 27, [1, 5067] ),
  taxon( 5179, "Buteo", "genus", 20, [1, 5067, 27] ),
  taxon( 5212, "Buteo jamaicensis", "species", 10, [1, 5067, 27, 5179] ),
  taxon( 5112, "Accipiter", "genus", 20, [1, 5067] ),
  taxon( 5115, "Accipiter cooperii", "species", 10, [1, 5067, 5112] ),
];

const mockNavigate = jest.fn( );
const compare = ( taxonId, otherTaxonId ) => renderComponent(
  <TaxaComparison
    navigateToTaxonDetails={mockNavigate}
    otherTaxonId={otherTaxonId}
    taxonId={taxonId}
  />,
);

const rowIds = ( ) => screen.getAllByTestId( /^TaxonTreeRow\.\d+$/ )
  .map( row => Number( row.props.testID.split( "." )[1] ) );

describe( "TaxaComparison", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  beforeEach( ( ) => {
    queryClient.clear( );
    inatjs.taxa.fetch.mockImplementation( async ids => makeResponse(
      TAXA.filter( ( { id } ) => ids.includes( id ) ),
    ) );
  } );

  it( "shows what two species share and where they split", async ( ) => {
    compare( 5212, 5115 );
    expect( await screen.findByText( "Same family" ) ).toBeVisible( );
    // The subfamily is a minor rank only one of them is in, so it isn't shown
    expect( rowIds( ) ).toEqual( [1, 5067, 5179, 5212, 5112, 5115] );

    fireEvent.press( screen.getByTestId( "TaxonomyTaxon.5112" ) );
    expect( mockNavigate ).toHaveBeenCalledWith( 5112 );
  } );

  it( "says when one contains the other", async ( ) => {
    compare( 5212, 5067 );
    expect( await screen.findByText( "Buteo jamaicensis is part of Accipitridae" ) )
      .toBeVisible( );
  } );
} );
