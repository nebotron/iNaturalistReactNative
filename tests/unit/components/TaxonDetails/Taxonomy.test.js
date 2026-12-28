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

jest.mock( "@react-navigation/native", ( ) => {
  const actualNav = jest.requireActual( "@react-navigation/native" );
  return {
    ...actualNav,
    useNavigation: jest.fn( ),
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

const mockRelatives = [
  { ...currentTaxon, observations_count: 1 },
  factory( "RemoteTaxon", {
    name: "Zhuliangomyces", rank: "genus", rank_level: 20, observations_count: 5,
  } ),
  factory( "RemoteTaxon", {
    name: "Limacella", rank: "genus", rank_level: 20, observations_count: 50,
  } ),
];

const renderTaxonomy = ( ) => renderComponent( <Taxonomy taxon={currentTaxon} /> );

beforeEach( ( ) => {
  inatjs.taxa.fetch.mockResolvedValue( makeResponse( [{ children: mockRelatives }] ) );
  inatjs.observations.taxonomy = jest.fn( ).mockResolvedValue(
    makeResponse( [{ id: mockRelatives[2].id }] ),
  );
} );

describe( "Taxonomy", ( ) => {
  test( "renders current taxon", ( ) => {
    renderTaxonomy( );

    const rankAndName = `${capitalizeFirstLetter( currentTaxon.rank )} · ${currentTaxon.name}`;
    const commonName = currentTaxon.preferred_common_name;
    const currentTaxonRow = screen.getByTestId( `TaxonomyTaxon.${currentTaxon.id}` );

    expect( currentTaxonRow ).toHaveTextContent( `${commonName}${rankAndName}` );
    expect( screen.getByTestId( `TaxonomyTaxon.${currentTaxon.id}.rank` ) )
      .toHaveTextContent( rankAndName );
  } );

  test( "shows just the rank under a taxon with no common name", ( ) => {
    const unnamed = { ...family, preferred_common_name: undefined };
    renderComponent( <Taxonomy taxon={{ ...currentTaxon, ancestors: [unnamed] }} /> );
    expect( screen.getByTestId( `TaxonomyTaxon.${family.id}.rank` ) )
      .toHaveTextContent( /^Family$/ );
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

  test( "shows children from the start, and hides them on request", ( ) => {
    renderTaxonomy( );
    const [child] = children;
    expect( screen.getByText( child.name ) ).toBeVisible( );

    fireEvent.press( screen.getByTestId( `TaxonTreeRow.${currentTaxon.id}.toggle` ) );
    expect( screen.queryByText( child.name ) ).not.toBeOnTheScreen( );
  } );

  test( "opens an ancestor in place to show relatives, most observed first", async ( ) => {
    renderTaxonomy( );
    fireEvent.press( screen.getByTestId( `TaxonTreeRow.${family.id}.toggle` ) );

    expect( await screen.findByText( "Limacella" ) ).toBeVisible( );
    const rowIds = screen.getAllByTestId( /^TaxonTreeRow\.\d+$/ )
      .map( row => Number( row.props.testID.split( "." )[1] ) );
    // The way to the current taxon comes first, however few observations it has
    expect( rowIds.slice( rowIds.indexOf( family.id ) ) ).toEqual( [
      family.id, currentTaxon.id, children[0].id, mockRelatives[2].id, mockRelatives[1].id,
    ] );
  } );

  test( "lines up every row at the left, however deep", async ( ) => {
    renderTaxonomy( );
    fireEvent.press( screen.getByTestId( `TaxonTreeRow.${family.id}.toggle` ) );
    await screen.findByText( "Limacella" );

    screen.getAllByTestId( /^TaxonTreeRow\.\d+$/ )
      .forEach( row => expect( row ).toHaveStyle( { paddingLeft: 0 } ) );
  } );

  test( "limits relatives to those the user has seen", async ( ) => {
    renderTaxonomy( );
    fireEvent.press( screen.getByTestId( `TaxonTreeRow.${family.id}.toggle` ) );
    await screen.findByText( "Limacella" );

    fireEvent.press( screen.getByTestId( "Taxonomy.filter.seen" ) );
    expect( await screen.findByText( "Limacella" ) ).toBeVisible( );
    expect( screen.queryByText( "Zhuliangomyces" ) ).not.toBeOnTheScreen( );
    // Never filtered out
    expect( screen.getByTestId( `TaxonTreeRow.${currentTaxon.id}` ) ).toBeVisible( );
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
