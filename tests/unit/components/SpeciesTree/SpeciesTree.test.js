import { fireEvent, screen } from "@testing-library/react-native";
import SpeciesTree from "components/SpeciesTree/SpeciesTree";
import initI18next from "i18n/initI18next";
import inatjs from "inaturalistjs";
import React from "react";
import factory, { makeResponse } from "tests/factory";
import { queryClient, renderComponent } from "tests/helpers/render";

const mockUser = factory( "LocalUser" );

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: ( ) => mockUser,
} ) );

const taxon = ( id, name, rank, rankLevel, parentId ) => ( {
  id, name, rank, rank_level: rankLevel, parent_id: parentId,
} );

describe( "SpeciesTree", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  beforeEach( ( ) => {
    queryClient.clear( );
    inatjs.observations.taxonomy = jest.fn( ).mockResolvedValue( makeResponse( [
      taxon( 48460, "Life", "stateofmatter", 100, null ),
      taxon( 1, "Animalia", "kingdom", 70, 48460 ),
      taxon( 5179, "Buteo", "genus", 20, 1 ),
      taxon( 5212, "Buteo jamaicensis", "species", 10, 5179 ),
      taxon( 5206, "Buteo lineatus", "species", 10, 5179 ),
    ] ) );
    inatjs.taxa.fetch.mockImplementation( async ids => makeResponse( [
      {
        ...taxon( 5212, "Buteo jamaicensis", "species", 10 ),
        preferred_common_name: "Red-tailed Hawk",
      },
    ].filter( ( { id } ) => [ids].flat( ).includes( id ) ) ) );
  } );

  it( "opens branches down to the next choice, with common names", async ( ) => {
    renderComponent( <SpeciesTree /> );
    expect( await screen.findByText( "Animalia" ) ).toBeVisible( );
    expect( screen.getByText( "2 Species" ) ).toBeVisible( );
    expect( screen.queryByText( "Buteo" ) ).not.toBeOnTheScreen( );

    fireEvent.press( screen.getByTestId( "TaxonTreeRow.1.toggle" ) );
    expect( await screen.findByText( "Red-tailed Hawk" ) ).toBeVisible( );
    expect( screen.getByTestId( "TaxonTreeRow.5206" ) ).toBeVisible( );

    fireEvent.press( screen.getByTestId( "TaxonTreeRow.1.toggle" ) );
    expect( screen.queryByText( "Red-tailed Hawk" ) ).not.toBeOnTheScreen( );
  } );
} );
