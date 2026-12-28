import { StackActions } from "@react-navigation/native";
import { fireEvent, screen } from "@testing-library/react-native";
import { videoLibraryPath } from "appConstants/paths";
import GroupPhotosContainer from "components/PhotoImporter/GroupPhotosContainer";
import initI18next from "i18n/initI18next";
import React from "react";
import {
  getPreviouslyUploadedDevicePhotoUrisSet,
} from "sharedHelpers/duplicateUploadedDevicePhotos";
import {
  getRemovedGroupPhotoUris,
  reloadRemovedGroupPhotoUris,
} from "sharedHelpers/removedGroupPhotoUris";
import useStore, { zustandStorage } from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

const mockDispatch = jest.fn( );
const groupPhotosOnlyState = { routes: [{ name: "GroupPhotos" }] };
const mockGetState = jest.fn( ( ) => groupPhotosOnlyState );

jest.mock( "@react-navigation/native", ( ) => {
  const actualNav = jest.requireActual( "@react-navigation/native" );
  return {
    ...actualNav,
    useNavigation: ( ) => ( {
      navigate: jest.fn( ),
      goBack: jest.fn( ),
      push: jest.fn( ),
      canGoBack: jest.fn( ( ) => false ),
      dispatch: mockDispatch,
      getState: mockGetState,
      addListener: jest.fn( ( ) => jest.fn( ) ),
      setOptions: jest.fn( ),
    } ),
  };
} );

const initialStoreState = useStore.getState( );

describe( "GroupPhotos delete syncs to device", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  beforeEach( ( ) => {
    useStore.setState( initialStoreState, true );
    zustandStorage.removeItem( "removedGroupPhotoUris" );
    reloadRemovedGroupPhotoUris( );
    jest.clearAllMocks( );
    mockGetState.mockImplementation( ( ) => groupPhotosOnlyState );
  } );

  // Removing a photo records its device URI instead of deleting it: the import
  // never touches the photo library, and the URI is offered later in Photo
  // Cleanup.
  it( "records the removed photo's device URI for later cleanup", async ( ) => {
    useStore.setState( {
      groupedPhotos: [{
        photos: [{
          image: { uri: "file:///local_1.jpg" },
          originalDevicePhotoUri: "ph://DEVICE-1",
        }],
      }],
    } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( "GroupPhotos.remove.file:///local_1.jpg" ) );

    expect( useStore.getState( ).pendingGroupPhotoDeletionUris ).toContain( "ph://DEVICE-1" );
    expect( getRemovedGroupPhotoUris( ) ).toContain( "ph://DEVICE-1" );
  } );

  // A GIF made from a library video is only a derivative: removing it (and
  // with it the video's sound) must leave the video itself alone.
  it( "does not stage the source video when its GIF is removed", async ( ) => {
    const gifUri = `file://${videoLibraryPath}/gif-1.gif`;
    useStore.setState( {
      groupedPhotos: [
        {
          photos: [{
            image: { uri: gifUri, type: "image/gif" },
            originalDevicePhotoUri: "ph://VIDEO-1",
          }],
          soundUri: "file:///video_audio_1.m4a",
        },
        { photos: [{ image: { uri: "file:///local_2.jpg" } }] },
      ],
    } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( `GroupPhotos.remove.${gifUri}` ) );

    expect( useStore.getState( ).pendingGroupPhotoDeletionUris ).not.toContain( "ph://VIDEO-1" );
    expect( getRemovedGroupPhotoUris( ) ).not.toContain( "ph://VIDEO-1" );
  } );

  // With nothing left to group, the user is taken straight back to the picker
  // they came from, which keeps its params.
  it( "returns to the photo picker after the last photo is removed", async ( ) => {
    mockGetState.mockImplementation( ( ) => ( {
      routes: [
        { name: "PhotoLibrary", params: { cmonBack: true } },
        { name: "GroupPhotos" },
      ],
    } ) );
    useStore.setState( {
      groupedPhotos: [{
        photos: [{
          image: { uri: "file:///local_1.jpg" },
          originalDevicePhotoUri: "ph://DEVICE-1",
        }],
      }],
    } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( "GroupPhotos.remove.file:///local_1.jpg" ) );

    expect( mockDispatch ).toHaveBeenCalledWith( StackActions.popTo( "PhotoLibrary", {
      cmonBack: true,
      fromGroupPhotos: false,
    } ) );
  } );

  it( "opens a fresh photo picker when none is underneath", async ( ) => {
    useStore.setState( {
      groupedPhotos: [{
        photos: [{
          image: { uri: "file:///local_1.jpg" },
          originalDevicePhotoUri: "ph://DEVICE-1",
        }],
      }],
    } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( "GroupPhotos.remove.file:///local_1.jpg" ) );

    expect( mockDispatch ).toHaveBeenCalledWith( StackActions.replace( "PhotoLibrary" ) );
  } );

  it( "stays on Group Photos while photos remain", async ( ) => {
    useStore.setState( {
      groupedPhotos: [
        { photos: [{ image: { uri: "file:///local_1.jpg" } }] },
        { photos: [{ image: { uri: "file:///local_2.jpg" } }] },
      ],
    } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( "GroupPhotos.remove.file:///local_1.jpg" ) );

    expect( mockDispatch ).not.toHaveBeenCalled( );
  } );

  describe( "in a group of photos", ( ) => {
    const makePhoto = n => ( {
      image: { uri: `file:///local_${n}.jpg` },
      originalDevicePhotoUri: `ph://DEVICE-${n}`,
    } );
    const removeButton = ( ) => screen.getByTestId( "GroupPhotos.remove.file:///local_1.jpg" );
    const groupedUris = ( ) => useStore.getState( ).groupedPhotos
      .map( group => group.photos.map( photo => photo.image.uri ) );
    const swipeToPage = index => fireEvent(
      screen.getByTestId( "GroupPhotos.carousel.file:///local_1.jpg" ),
      "momentumScrollEnd",
      {
        nativeEvent: {
          contentOffset: { x: index * 200, y: 0 },
          contentSize: { width: 600, height: 200 },
          layoutMeasurement: { width: 200, height: 200 },
        },
      },
    );

    const renderGroup = ( ) => {
      useStore.setState( {
        groupedPhotos: [{ photos: [makePhoto( 1 ), makePhoto( 2 ), makePhoto( 3 )] }],
      } );
      renderComponent( <GroupPhotosContainer /> );
    };

    it( "removes only the first photo before any swipe", ( ) => {
      renderGroup( );
      fireEvent.press( removeButton( ) );

      expect( groupedUris( ) ).toEqual( [["file:///local_2.jpg", "file:///local_3.jpg"]] );
      expect( getRemovedGroupPhotoUris( ) ).toEqual( ["ph://DEVICE-1"] );
      expect( mockDispatch ).not.toHaveBeenCalled( );
    } );

    it( "removes only the photo swiped to", ( ) => {
      renderGroup( );
      swipeToPage( 1 );
      fireEvent.press( removeButton( ) );

      expect( groupedUris( ) ).toEqual( [["file:///local_1.jpg", "file:///local_3.jpg"]] );
      expect( getRemovedGroupPhotoUris( ) ).toEqual( ["ph://DEVICE-2"] );
    } );

    it( "acts on the page left in view after the last photo is removed and restored", ( ) => {
      renderGroup( );
      swipeToPage( 2 );
      fireEvent.press( removeButton( ) );
      expect( groupedUris( ) ).toEqual( [["file:///local_1.jpg", "file:///local_2.jpg"]] );

      fireEvent.press( screen.getByTestId( "GroupPhotos.undo" ) );
      expect( groupedUris( )[0] ).toHaveLength( 3 );

      fireEvent.press( removeButton( ) );
      expect( groupedUris( ) ).toEqual( [["file:///local_1.jpg", "file:///local_3.jpg"]] );
    } );
  } );

  // Removing a photo is a decision about the photo, not about the import, so
  // abandoning the import leaves it recorded for the imported album.
  it( "keeps the removed photo's device URI after discarding the import", async ( ) => {
    useStore.setState( {
      groupedPhotos: [
        {
          photos: [{
            image: { uri: "file:///local_1.jpg" },
            originalDevicePhotoUri: "ph://DEVICE-1",
          }],
        },
        {
          photos: [{
            image: { uri: "file:///local_2.jpg" },
            originalDevicePhotoUri: "ph://DEVICE-2",
          }],
        },
      ],
    } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( "GroupPhotos.remove.file:///local_1.jpg" ) );
    fireEvent.press( screen.getByTestId( "GroupPhotos.discard" ) );

    expect( getRemovedGroupPhotoUris( ) ).toContain( "ph://DEVICE-1" );
    expect( getRemovedGroupPhotoUris( ) ).not.toContain( "ph://DEVICE-2" );
  } );

  // Discarding saves nothing, so the photos still in the batch are left
  // exactly as they were: still offered by the picker, and not staged for
  // the imported album either, since nothing was deleted.
  it( "leaves a discarded batch neither saved nor staged for cleanup", async ( ) => {
    useStore.setState( {
      groupedPhotos: [{
        photos: [{
          image: { uri: "file:///local_1.jpg" },
          originalDevicePhotoUri: "ph://DEVICE-1",
        }],
      }],
    } );
    renderComponent( <GroupPhotosContainer /> );

    fireEvent.press( screen.getByTestId( "GroupPhotos.discard" ) );

    expect(
      getPreviouslyUploadedDevicePhotoUrisSet( global.realm ),
    ).not.toContain( "ph://DEVICE-1" );
    expect( getRemovedGroupPhotoUris( ) ).not.toContain( "ph://DEVICE-1" );
  } );
} );
