import { fireEvent, screen } from "@testing-library/react-native";
import PosterView from "components/Explore/PosterView";
import i18next from "i18next";
import React from "react";
import { renderComponent } from "tests/helpers/render";

const mockPosterSpecies = {
  total: 600,
  species: [
    {
      id: 10,
      name: "Corvus corax",
      commonName: "Common Raven",
      iconicTaxonName: "Aves",
      ancestorIds: [48460, 1, 3],
      count: 40,
      photo: {
        url: "https://static.inaturalist.org/photos/1/small.jpg",
        attribution: "(c) Raven Photographer, some rights reserved (CC BY)",
        licenseCode: "cc-by",
      },
    },
    {
      id: 11,
      name: "Quercus agrifolia",
      commonName: "Coast Live Oak",
      iconicTaxonName: "Plantae",
      ancestorIds: [48460, 47126],
      count: 4,
      photo: null,
    },
  ],
};

jest.mock( "components/Explore/hooks/usePosterSpecies", ( ) => ( {
  usePosterSpecies: ( ) => ( {
    data: mockPosterSpecies,
    isFetching: false,
    isError: false,
  } ),
  usePosterTaxonNames: ( ) => new Map( ),
} ) );

describe( "PosterView", ( ) => {
  it( "reports how many species match the search", ( ) => {
    const onCount = jest.fn( );
    renderComponent( <PosterView canFetch isConnected queryParams={{}} onCount={onCount} /> );
    expect( onCount ).toHaveBeenCalledWith( 600 );
  } );

  it( "says when only the most observed species fit", ( ) => {
    renderComponent( <PosterView canFetch isConnected queryParams={{}} /> );
    expect( screen.getByText( i18next.t( "Poster-shows-the-X-most-observed-species", {
      count: 2,
    } ) ) ).toBeVisible( );
  } );

  it( "credits every photo on the poster", ( ) => {
    renderComponent( <PosterView canFetch isConnected queryParams={{}} /> );
    fireEvent.press( screen.getByLabelText( i18next.t( "Photo-credits" ) ) );
    expect( screen.getByText( "Common Raven (Corvus corax)" ) ).toBeVisible( );
    expect( screen.getByText( "(c) Raven Photographer, some rights reserved (CC BY)" ) )
      .toBeVisible( );
    // No photo, so nothing to credit
    expect( screen.queryByText( "Coast Live Oak (Quercus agrifolia)" ) ).toBeNull( );
  } );
} );
