import { fireEvent, screen } from "@testing-library/react-native";
import GroupPhotosContainer from "components/PhotoImporter/GroupPhotosContainer";
import initI18next from "i18n/initI18next";
import React from "react";
import {
  getRemovedGroupPhotoUris,
  reloadRemovedGroupPhotoUris,
} from "sharedHelpers/removedGroupPhotoUris";
import useStore, { zustandStorage } from "stores/useStore";
import { waitOutDoubleTap } from "tests/helpers/doubleTap";
import { renderComponent } from "tests/helpers/render";

const groupPhotosOnlyState = { routes: [{ name: "GroupPhotos" }] };

jest.mock( "@react-navigation/native", ( ) => {
  const actualNav = jest.requireActual( "@react-navigation/native" );
  return {
    ...actualNav,
    useNavigation: ( ) => ( {
      navigate: jest.fn( ),
      goBack: jest.fn( ),
      push: jest.fn( ),
      canGoBack: jest.fn( ( ) => false ),
      dispatch: jest.fn( ),
      getState: ( ) => groupPhotosOnlyState,
      addListener: jest.fn( ( ) => jest.fn( ) ),
      setOptions: jest.fn( ),
    } ),
  };
} );

const initialStoreState = useStore.getState( );

const threePhotos = ( ) => [1, 2, 3].map( n => ( {
  photos: [{
    image: { uri: `file:///local_${n}.jpg` },
    originalDevicePhotoUri: `ph://DEVICE-${n}`,
  }],
} ) );

const uris = ( ) => useStore.getState( ).groupedPhotos.map(
  group => ( group.photos || [] ).map( photo => photo.image.uri ),
);

describe( "GroupPhotos undo", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  beforeEach( ( ) => {
    useStore.setState( initialStoreState, true );
    zustandStorage.removeItem( "removedGroupPhotoUris" );
    reloadRemovedGroupPhotoUris( );
  } );

  it( "disables the undo button before anything has changed", ( ) => {
    useStore.setState( { groupedPhotos: threePhotos( ) } );
    renderComponent( <GroupPhotosContainer /> );
    expect( screen.getByTestId( "GroupPhotos.undo" ) ).toBeDisabled( );
  } );

  it( "undoes a removal, including its removed-photo bookkeeping", ( ) => {
    const groups = threePhotos( );
    useStore.setState( { groupedPhotos: groups } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( "GroupPhotos.remove.file:///local_2.jpg" ) );
    expect( uris( ) ).toEqual( [["file:///local_1.jpg"], ["file:///local_3.jpg"]] );
    expect( getRemovedGroupPhotoUris( ) ).toContain( "ph://DEVICE-2" );

    fireEvent.press( screen.getByTestId( "GroupPhotos.undo" ) );

    expect( useStore.getState( ).groupedPhotos ).toEqual( groups );
    expect( getRemovedGroupPhotoUris( ) ).not.toContain( "ph://DEVICE-2" );
    expect( useStore.getState( ).pendingGroupPhotoDeletionUris ).not.toContain( "ph://DEVICE-2" );
    expect( screen.getByTestId( "GroupPhotos.undo" ) ).toBeDisabled( );
  } );

  it( "undoes a combine, then a separate, one step at a time", async ( ) => {
    const groups = threePhotos( );
    useStore.setState( { groupedPhotos: groups } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( "GroupPhotos.file:///local_1.jpg" ) );

    await waitOutDoubleTap( );
    fireEvent.press( screen.getByTestId( "GroupPhotos.file:///local_2.jpg" ) );
    await waitOutDoubleTap( );
    fireEvent.press( screen.getByLabelText( /Combine Photos/ ) );
    expect( uris( ) ).toHaveLength( 2 );
    const combined = useStore.getState( ).groupedPhotos;

    const combinedFirstUri = combined[0].photos[0].image.uri;
    fireEvent.press( screen.getByTestId( `GroupPhotos.separate.${combinedFirstUri}` ) );
    expect( uris( ) ).toHaveLength( 3 );

    fireEvent.press( screen.getByTestId( "GroupPhotos.undo" ) );
    expect( useStore.getState( ).groupedPhotos ).toEqual( combined );

    fireEvent.press( screen.getByTestId( "GroupPhotos.undo" ) );
    expect( useStore.getState( ).groupedPhotos ).toEqual( groups );
  } );

  it( "keeps a photo that finished copying when undoing past it", ( ) => {
    const pending = { image: { uri: "ph://PENDING" }, pending: true };
    useStore.setState( {
      groupedPhotos: [{ photos: [pending] }, ...threePhotos( )],
    } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( "GroupPhotos.remove.file:///local_3.jpg" ) );
    const landed = { image: { uri: "file:///landed.jpg" } };
    useStore.getState( ).resolveGroupedPhotoPlaceholder( "ph://PENDING", { photos: [landed] } );

    fireEvent.press( screen.getByTestId( "GroupPhotos.undo" ) );

    expect( uris( ) ).toEqual( [
      ["file:///landed.jpg"],
      ["file:///local_1.jpg"],
      ["file:///local_2.jpg"],
      ["file:///local_3.jpg"],
    ] );
  } );
} );
