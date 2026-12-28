import { fireEvent, screen } from "@testing-library/react-native";
import Taxonomy from "components/TaxonDetails/Taxonomy";
import inatjs from "inaturalistjs";
import React from "react";
import fetchCoarseUserLocation from "sharedHelpers/fetchCoarseUserLocation";
import factory, { makeResponse } from "tests/factory";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHelpers/fetchCoarseUserLocation", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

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

const family = factory( "RemoteTaxon", {
  name: "Amanitaceae", rank: "family", rank_level: 30,
} );
const minorRank = factory( "RemoteTaxon", {
  name: "Amanitineae", rank: "suborder", rank_level: 37,
} );

const children = [factory( "RemoteTaxon", {
  name: "Amanitina",
  preferred_common_name: "Amanita Subg. Amanitina",
  rank_level: 15,
  rank: "subgenus",
  observations_count: 5,
} ),
factory( "RemoteTaxon", {
  name: "Lepidella",
  rank_level: 15,
  rank: "subgenus",
  observations_count: 50,
} ),
];

const currentTaxon = factory( "RemoteTaxon", {
  name: "Amanita",
  preferred_common_name: "Amanita Mushrooms",
  rank: "genus",
  rank_level: 20,
  ancestors: [...ancestors, minorRank, family],
  children,
} );

const renderTaxonomy = props => renderComponent(
  // eslint-disable-next-line react/jsx-props-no-spreading
  <Taxonomy taxon={currentTaxon} {...props} />,
);

beforeEach( ( ) => {
  mockPush.mockClear( );
  inatjs.observations.taxonomy = jest.fn( ).mockResolvedValue(
    makeResponse( [{ id: children[1].id }] ),
  );
} );

describe( "Taxonomy", ( ) => {
  test( "renders current taxon", ( ) => {
    renderTaxonomy( );

    const rankAndName = `${capitalizeFirstLetter( currentTaxon.rank )} ${currentTaxon.name}`;
    const commonName = currentTaxon.preferred_common_name;
    const currentTaxonRow = screen.getByTestId( `TaxonomyTaxon.${currentTaxon.id}` );

    expect( currentTaxonRow ).toHaveTextContent( `${commonName} (${rankAndName})` );
  } );

  test( "renders all ancestors in the main ranks", ( ) => {
    renderTaxonomy( );

    ancestors.forEach( ancestor => {
      const ancestorName = screen.getByText( ancestor.name );
      const ancestorCommonName = screen.getByText( ancestor.preferred_common_name );

      expect( ancestorName ).toBeVisible( );
      expect( ancestorCommonName ).toBeVisible( );
    } );
  } );

  test( "shows ancestors, the taxon, then its children, most observed first", ( ) => {
    renderTaxonomy( );
    const rowIds = screen.getAllByTestId( /^TaxonTreeRow\.\d+$/ )
      .map( row => Number( row.props.testID.split( "." )[1] ) );
    expect( rowIds ).toEqual( [
      ...ancestors.map( ( { id } ) => id ),
      family.id,
      currentTaxon.id,
      children[1].id,
      children[0].id,
    ] );
  } );

  test( "lines up every row at the left", ( ) => {
    renderTaxonomy( );
    screen.getAllByTestId( /^TaxonTreeRow\.\d+$/ )
      .forEach( row => expect( row ).toHaveStyle( { paddingLeft: 0 } ) );
  } );

  test( "limits children to those the user has seen", async ( ) => {
    renderTaxonomy( );
    fireEvent.press( screen.getByTestId( "Taxonomy.filter.seen" ) );
    expect( await screen.findByText( children[1].name ) ).toBeVisible( );
    expect( screen.queryByText( children[0].name ) ).not.toBeOnTheScreen( );
    expect( screen.getByTestId( `TaxonTreeRow.${currentTaxon.id}` ) ).toBeVisible( );
  } );

  test( "takes the tree along to a child's page", ( ) => {
    const rowPositions = { [currentTaxon.id]: 300 };
    renderTaxonomy( { getRowPositions: ( ) => rowPositions } );
    fireEvent.press( screen.getByTestId( `TaxonomyTaxon.${children[0].id}` ) );
    expect( mockPush ).toHaveBeenCalledWith( "TaxonDetails", expect.objectContaining( {
      id: children[0].id,
      taxonTree: expect.objectContaining( {
        taxon: expect.objectContaining( { id: children[0].id, name: children[0].name } ),
        ancestors: [...currentTaxon.ancestors, currentTaxon]
          .map( ( { id } ) => expect.objectContaining( { id } ) ),
        rowPositions,
      } ),
    } ) );
  } );

  test( "takes only what's above an ancestor along to its page", ( ) => {
    renderTaxonomy( );
    fireEvent.press( screen.getByTestId( `TaxonomyTaxon.${ancestors[1].id}` ) );
    expect( mockPush ).toHaveBeenCalledWith( "TaxonDetails", expect.objectContaining( {
      id: ancestors[1].id,
      taxonTree: expect.objectContaining( {
        ancestors: [expect.objectContaining( { id: ancestors[0].id } )],
      } ),
    } ) );
  } );

  test( "shows everything and says so when there's no location for Nearby", async ( ) => {
    fetchCoarseUserLocation.mockResolvedValue( null );
    renderTaxonomy( );
    fireEvent.press( screen.getByTestId( "Taxonomy.filter.nearby" ) );
    expect( await screen.findByText( /Your location is needed/ ) ).toBeVisible( );
    expect( screen.getByText( children[0].name ) ).toBeVisible( );
  } );

  test( "hides minor ranks until asked", ( ) => {
    renderTaxonomy( );
    expect( screen.queryByText( "Amanitineae" ) ).not.toBeOnTheScreen( );
    fireEvent.press( screen.getByText( "Show 1 more rank" ) );
    expect( screen.getByText( "Amanitineae" ) ).toBeVisible( );
  } );
} );
