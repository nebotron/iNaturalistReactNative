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
  taxon( 5067001, "Buteo lineatus", "species", 10, [1, 5067, 27, 5179] ),
  taxon( 5115, "Accipiter cooperii", "species", 10, [1, 5067, 5112] ),
];

const mockNavigate = jest.fn( );
const mockRemove = jest.fn( );
const compare = ( ...taxonIds ) => renderComponent(
  <TaxaComparison
    navigateToTaxonDetails={mockNavigate}
    onRemove={mockRemove}
    taxonIds={taxonIds}
  />,
);

const rowIds = ( ) => screen.getAllByTestId( /^CladogramRow\.\d+$/ )
  .map( row => Number( row.props.testID.split( "." )[1] ) );

describe( "TaxaComparison", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  beforeEach( ( ) => {
    queryClient.clear( );
    inatjs.taxa.fetch.mockImplementation( async ids => makeResponse(
      TAXA.filter( ( { id } ) => ids.includes( id ) ),
    ) );
  } );

  it( "shows where two species split and what's on the way to each", async ( ) => {
    compare( 5212, 5115 );
    expect( await screen.findByText( "Same family" ) ).toBeVisible( );
    expect( rowIds( ) ).toEqual( [5212, 5067, 5115] );
    // The subfamily is a minor rank, so it isn't named
    expect( screen.getByTestId( "CladogramRow.5212.passed" ) ).toHaveTextContent( "Buteo" );

    fireEvent.press( screen.getByTestId( "CladogramRow.5067.group" ) );
    expect( mockNavigate ).toHaveBeenCalledWith( 5067 );
  } );

  it( "puts the closest relatives of several species together", async ( ) => {
    compare( 5212, 5115, 5067001 );
    expect( await screen.findByText( "Same family" ) ).toBeVisible( );
    expect( rowIds( ) ).toEqual( [5212, 5179, 5067001, 5067, 5115] );

    fireEvent.press( screen.getByTestId( "CladogramRow.5115.remove" ) );
    expect( mockRemove ).toHaveBeenCalledWith( 5115 );
  } );

  it( "says when one contains the other", async ( ) => {
    compare( 5212, 5067 );
    expect( await screen.findByText( "Buteo jamaicensis is part of Accipitridae" ) )
      .toBeVisible( );
    expect( rowIds( ) ).toEqual( [5067, 5212] );
  } );

  it( "leaves out birds' banding codes", async ( ) => {
    const names = { 5212: "Red-tailed Hawk · RTHA · Buse à queue rousse", 5115: "COHA" };
    inatjs.taxa.fetch.mockImplementation( async ids => makeResponse(
      TAXA.filter( ( { id } ) => ids.includes( id ) ).map( bird => ( {
        ...bird, iconic_taxon_name: "Aves", preferred_common_name: names[bird.id],
      } ) ),
    ) );
    compare( 5212, 5115 );
    expect( await screen.findByText( /Red-Tailed Hawk · Buse/i ) ).toBeVisible( );
    expect( screen.queryByText( /RTHA|COHA/i ) ).toBeNull( );
    expect( screen.getByTestId( "CladogramRow.5115" ) ).toHaveTextContent( /Accipiter cooperii/ );
  } );
} );
