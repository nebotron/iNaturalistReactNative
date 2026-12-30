import { fireEvent, render, screen } from "@testing-library/react-native";
import Taxonomy from "components/TaxonDetails/Taxonomy";
import initI18next from "i18n/initI18next";
import React from "react";
import factory from "tests/factory";

const mockUser = factory( "LocalUser" );

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: ( ) => mockUser,
} ) );

const mockPush = jest.fn( );

jest.mock( "@react-navigation/native", ( ) => {
  const actualNav = jest.requireActual( "@react-navigation/native" );
  return {
    ...actualNav,
    useNavigation: ( ) => ( { push: mockPush } ),
    useRoute: jest.fn( ( ) => ( { } ) ),
  };
} );

const capitalizeFirstLetter = s => s.charAt( 0 ).toUpperCase( ) + s.slice( 1 );

const ancestors = [
  factory( "RemoteTaxon", {
    name: "Fungi",
    preferred_common_name: "Fungi Including Lichens",
    rank: "kingdom",
    rank_level: 80,
  } ),
  factory( "RemoteTaxon", {
    name: "Agaricomycetes",
    preferred_common_name: "Mushrooms, Bracket Fungi, Puffballs, and Allies",
    rank: "class",
    rank_level: 60,
  } ),
];

const children = [factory( "RemoteTaxon", {
  name: "Amanitina",
  preferred_common_name: "Amanita Subg. Amanitina",
  rank_level: 15,
  rank: "subgenus",
} ),
];

const currentTaxon = factory( "RemoteTaxon", {
  name: "Amanita",
  preferred_common_name: "Amanita Mushrooms",
  rank: "genus",
  rank_level: 20,
  ancestors,
  children,
} );

beforeAll( async ( ) => {
  await initI18next( );
} );

describe( "Taxonomy", ( ) => {
  test( "renders current taxon", ( ) => {
    render( <Taxonomy taxon={currentTaxon} /> );

    const rankAndName = `${capitalizeFirstLetter( currentTaxon.rank )} ${currentTaxon.name}`;
    const commonName = currentTaxon.preferred_common_name;
    const currentTaxonRow = screen.getByTestId( `TaxonomyTaxon.${currentTaxon.id}` );

    expect( currentTaxonRow ).toHaveTextContent( `${commonName} (${rankAndName})` );
  } );

  test( "renders all ancestors", ( ) => {
    render( <Taxonomy taxon={currentTaxon} /> );

    currentTaxon.ancestors.forEach( ancestor => {
      const ancestorName = screen.getByText( ancestor.name );
      const ancestorCommonName = screen.getByText( ancestor.preferred_common_name );

      expect( ancestorName ).toBeVisible( );
      expect( ancestorCommonName ).toBeVisible( );
    } );
  } );

  test( "always shows children, after the current taxon", ( ) => {
    render( <Taxonomy taxon={currentTaxon} /> );

    expect( screen.getByText( children[0].name ) ).toBeVisible( );
    expect( screen.getByText( children[0].preferred_common_name ) ).toBeVisible( );
    const rowIds = screen.getAllByTestId( /^TaxonomyTaxon\./ )
      .map( row => Number( row.props.testID.split( "." )[1] ) );
    expect( rowIds ).toEqual(
      [...ancestors, currentTaxon, ...children].map( ( { id } ) => id ),
    );
  } );

  test( "takes the tree and where it was along to a child's page", ( ) => {
    const rowPositions = { [currentTaxon.id]: 300 };
    render( <Taxonomy taxon={currentTaxon} getRowPositions={( ) => rowPositions} /> );
    fireEvent.press( screen.getByTestId( `TaxonomyTaxon.${children[0].id}` ) );

    expect( mockPush ).toHaveBeenCalledWith( "TaxonDetails", expect.objectContaining( {
      id: children[0].id,
      taxonTree: {
        taxon: expect.objectContaining( { id: children[0].id, name: children[0].name } ),
        ancestors: [...ancestors, currentTaxon]
          .map( ( { id } ) => expect.objectContaining( { id } ) ),
        rowPositions,
      },
    } ) );
  } );

  test( "takes only what's above an ancestor along to its page", ( ) => {
    render( <Taxonomy taxon={currentTaxon} /> );
    fireEvent.press( screen.getByTestId( `TaxonomyTaxon.${ancestors[1].id}` ) );

    expect( mockPush ).toHaveBeenCalledWith( "TaxonDetails", expect.objectContaining( {
      id: ancestors[1].id,
      taxonTree: expect.objectContaining( {
        ancestors: [expect.objectContaining( { id: ancestors[0].id } )],
      } ),
    } ) );
  } );

  test( "opens the compare screen with the current taxon", ( ) => {
    render( <Taxonomy taxon={currentTaxon} hideNavButtons /> );
    fireEvent.press( screen.getByText( "COMPARE WITH ANOTHER TAXON" ) );

    expect( mockPush ).toHaveBeenCalledWith( "CompareTaxa", {
      taxonIds: [currentTaxon.id],
      hideNavButtons: true,
      selectableForExplore: undefined,
    } );
  } );
} );
