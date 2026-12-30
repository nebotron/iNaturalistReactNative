import { act, fireEvent, screen } from "@testing-library/react-native";
import GroupPhotosContainer from "components/PhotoImporter/GroupPhotosContainer";
import { CustomFlashList } from "components/SharedComponents";
import initI18next from "i18n/initI18next";
import React from "react";
import { predictOffline } from "sharedHooks/useSuggestions/useOfflineSuggestions";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHooks/useSuggestions/useOfflineSuggestions", ( ) => ( {
  __esModule: true,
  predictOffline: jest.fn( ),
} ) );

// Names every ancestor, so sorting never needs a request
jest.mock( "sharedHelpers/offlineTaxonomy", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/offlineTaxonomy" ),
  loadTaxonomyCache: jest.fn( async ( ) => new Map( [
    [1, { name: "Animalia" }],
    [2, { name: "Aves" }],
    [3, { name: "Insecta" }],
  ] ) ),
} ) );

const suggestion = ( id, name, ancestorIds, score = 90 ) => ( {
  combined_score: score,
  taxon: {
    id, name, rank_level: 10, ancestor_ids: ancestorIds,
  },
} );

const ROBIN = suggestion( 10, "Turdus migratorius", [1, 2, 10] );
const CROW = suggestion( 11, "Corvus corax", [1, 2, 11] );
const BEE = suggestion( 12, "Apis mellifera", [1, 3, 12] );

const initialStoreState = useStore.getState( );

const group = name => ( { photos: [{ image: { uri: `file:///${name}.jpg` } }] } );

// Cells are positioned absolutely, so the order they render in says nothing
// about where they are: read what the list was given
const shownGroups = ( ) => screen.UNSAFE_getByType( CustomFlashList ).props.data;

const shownOrder = ( ) => shownGroups( )
  .map( item => item.photos?.[0].image.uri ?? item.soundUri );

const storedOrder = ( ) => useStore.getState( ).groupedPhotos
  .map( item => item.photos?.[0].image.uri ?? item.soundUri );

const settle = ( ) => act( async ( ) => {
  await new Promise( resolve => { setTimeout( resolve, 50 ); } );
} );

const pressSort = async ( ) => {
  fireEvent.press( screen.getByTestId( "GroupPhotos.sortByTaxon" ) );
  await settle( );
};

// Each test names its own photos, since predictions are remembered by uri
const predictions = {};

describe( "GroupPhotos sorted by taxon", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  beforeEach( ( ) => {
    useStore.setState( initialStoreState, true );
    predictOffline.mockReset( );
    predictOffline.mockImplementation( async ( { photoUri } ) => {
      const results = predictions[photoUri];
      if ( !results ) throw new Error( "unreadable" );
      return { results };
    } );
  } );

  it( "puts similar organisms together, and goes back to date order", async ( ) => {
    predictions["file:///a-bee1.jpg"] = [BEE];
    // Its best suggestion isn't listed first
    predictions["file:///a-robin.jpg"] = [{ ...BEE, combined_score: 5 }, ROBIN];
    predictions["file:///a-bee2.jpg"] = [BEE];
    predictions["file:///a-crow.jpg"] = [CROW];
    const stored = [
      { soundUri: "file:///a.m4a" },
      ...["a-unreadable", "a-bee1", "a-robin", "a-bee2", "a-crow"].map( group ),
    ];
    useStore.setState( { groupedPhotos: stored } );
    renderComponent( <GroupPhotosContainer /> );
    await settle( );
    expect( predictOffline ).not.toHaveBeenCalled( );

    await pressSort( );
    expect( shownOrder( ) ).toEqual( [
      "file:///a-crow.jpg",
      "file:///a-robin.jpg",
      "file:///a-bee1.jpg",
      "file:///a-bee2.jpg",
      "file:///a.m4a",
      "file:///a-unreadable.jpg",
    ] );
    // Only the display is sorted
    expect( useStore.getState( ).groupedPhotos ).toBe( stored );
    expect( screen.getByLabelText( "Sort photos by date" ) ).toBeVisible( );

    await pressSort( );
    expect( shownGroups( ) ).toBe( stored );

    // Photos already predicted aren't predicted again
    await pressSort( );
    expect( predictOffline ).toHaveBeenCalledTimes( 5 );
  } );

  it( "acts on the photo that was tapped, not the one stored at its position", async ( ) => {
    predictions["file:///b-bee.jpg"] = [BEE];
    predictions["file:///b-crow.jpg"] = [CROW];
    predictions["file:///b-robin.jpg"] = [ROBIN];
    useStore.setState( { groupedPhotos: ["b-bee", "b-robin", "b-crow"].map( group ) } );
    renderComponent( <GroupPhotosContainer /> );
    await pressSort( );

    fireEvent.press( screen.getByTestId( "GroupPhotos.file:///b-crow.jpg" ) );
    fireEvent.press( screen.getByTestId( "GroupPhotos.file:///b-robin.jpg" ) );
    fireEvent.press( screen.getByTestId( "GroupPhotos.combine" ) );
    await settle( );
    const combined = useStore.getState( ).groupedPhotos.find( g => g.photos.length === 2 );
    expect( combined.photos.map( photo => photo.image.uri ).sort( ) )
      .toEqual( ["file:///b-crow.jpg", "file:///b-robin.jpg"] );

    fireEvent.press( screen.getByTestId( "GroupPhotos.undo" ) );
    await settle( );
    expect( storedOrder( ) )
      .toEqual( ["file:///b-bee.jpg", "file:///b-robin.jpg", "file:///b-crow.jpg"] );
    expect( shownOrder( ) )
      .toEqual( ["file:///b-crow.jpg", "file:///b-robin.jpg", "file:///b-bee.jpg"] );
  } );

  it( "waits for photos still being copied, then sorts once", async ( ) => {
    predictions["file:///c-bee.jpg"] = [BEE];
    predictions["file:///c-robin.jpg"] = [ROBIN];
    predictions["file:///c-crow.jpg"] = [CROW];
    useStore.setState( {
      groupedPhotos: [
        group( "c-bee" ),
        group( "c-robin" ),
        { photos: [{ image: { uri: "ph://C" }, pending: true }] },
      ],
    } );
    renderComponent( <GroupPhotosContainer /> );
    await pressSort( );
    expect( shownOrder( ) )
      .toEqual( ["file:///c-bee.jpg", "file:///c-robin.jpg", "ph://C"] );

    act( ( ) => {
      useStore.getState( ).resolveGroupedPhotoPlaceholder( "ph://C", group( "c-crow" ) );
    } );
    await settle( );
    expect( shownOrder( ) )
      .toEqual( ["file:///c-crow.jpg", "file:///c-robin.jpg", "file:///c-bee.jpg"] );
  } );

  it( "predicts with the location Photos has for the photo", async ( ) => {
    predictions["file:///d.jpg"] = [BEE];
    useStore.setState( {
      groupedPhotos: [{
        photos: [{
          image: { uri: "file:///d.jpg", deviceLocation: { latitude: 1, longitude: 2 } },
        }],
      }],
    } );
    renderComponent( <GroupPhotosContainer /> );
    await pressSort( );
    expect( predictOffline ).toHaveBeenCalledWith(
      expect.objectContaining( { photoUri: "file:///d.jpg", latitude: 1, longitude: 2 } ),
    );
  } );
} );
