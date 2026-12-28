import { fireEvent, screen } from "@testing-library/react-native";
import SpeciesTree from "components/SpeciesTree/SpeciesTree";
import initI18next from "i18n/initI18next";
import inatjs from "inaturalistjs";
import React from "react";
import useStore from "stores/useStore";
import factory, { makeResponse } from "tests/factory";
import { queryClient, renderComponent } from "tests/helpers/render";

const mockUser = factory( "LocalUser" );
let mockCurrentUser = mockUser;

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: ( ) => mockCurrentUser,
} ) );

const mockPopTo = jest.fn( );
const mockPush = jest.fn( );
jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useNavigation: ( ) => ( { popTo: mockPopTo, push: mockPush } ),
} ) );

const mockLocalTaxa = [
  {
    id: 1, name: "Animalia", rank: "kingdom", rank_level: 70, parent_id: null, direct_obs_count: 1,
  },
];
jest.mock( "components/SpeciesTree/localSpeciesTree", ( ) => ( {
  __esModule: true,
  default: jest.fn( async ( ) => mockLocalTaxa ),
} ) );

const initialStoreState = useStore.getState( );

const taxon = ( id, name, rank, rankLevel, parentId ) => ( {
  id, name, rank, rank_level: rankLevel, parent_id: parentId,
} );

describe( "SpeciesTree", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  beforeEach( ( ) => {
    queryClient.clear( );
    useStore.setState( initialStoreState, true );
    mockCurrentUser = mockUser;
    mockPopTo.mockClear( );
    mockPush.mockClear( );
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

  it( "searches My Observations for a pressed taxon", async ( ) => {
    renderComponent( <SpeciesTree /> );
    fireEvent.press( await screen.findByTestId( "TaxonTreeRow.1.toggle" ) );
    await screen.findByText( "Red-tailed Hawk" );

    fireEvent.press( screen.getByTestId( "TaxonomyTaxon.5212" ) );
    expect( useStore.getState( ).myObservations ).toMatchObject( {
      searchedTaxon: {
        id: 5212, name: "Buteo jamaicensis", preferredCommonName: "Red-tailed Hawk",
      },
      previousTaxonSearch: { taxon: null },
    } );
    expect( mockPopTo ).toHaveBeenCalledWith( "ObsList" );
    expect( mockPush ).not.toHaveBeenCalled( );
  } );

  it( "opens a pressed taxon's page when signed out", async ( ) => {
    mockCurrentUser = null;
    renderComponent( <SpeciesTree /> );

    fireEvent.press( await screen.findByTestId( "TaxonomyTaxon.1" ) );
    expect( mockPush ).toHaveBeenCalledWith( "TaxonDetails", { id: 1 } );
    expect( useStore.getState( ).myObservations.searchedTaxon ).toBeNull( );
  } );
} );
