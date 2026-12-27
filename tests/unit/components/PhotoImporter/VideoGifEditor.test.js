import {
  act, fireEvent, screen, waitFor,
} from "@testing-library/react-native";
import { videoLibraryPath } from "appConstants/paths";
import GroupPhotosContainer from "components/PhotoImporter/GroupPhotosContainer";
import initI18next from "i18n/initI18next";
import React from "react";
import { Alert, NativeModules } from "react-native";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

const mockConvertVideoToGif = jest.fn( );
const mockVideoDuration = jest.fn( );
const originalImageCropper = NativeModules.ImageCropper;

const GIF_URI = `file://${videoLibraryPath}/gif-1.gif`;
const VIDEO_URI = "ph://VIDEO-1";

const gifPhoto = {
  image: { uri: GIF_URI, type: "image/gif" },
  croppable: false,
  originalDevicePhotoUri: VIDEO_URI,
  videoUri: VIDEO_URI,
};
const jpegPhoto = { image: { uri: "file:///photo.jpg" } };

const initialStoreState = useStore.getState( );

const gifInStore = ( ) => useStore.getState( ).groupedPhotos[0].photos[0];

const openEditor = async ( ) => {
  renderComponent( <GroupPhotosContainer /> );
  fireEvent.press( screen.getByTestId( `GroupPhotos.editGif.${GIF_URI}` ) );
  await screen.findByTestId( "VideoGifEditor.start.time" );
};

describe( "VideoGifEditor", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  beforeEach( ( ) => {
    jest.clearAllMocks( );
    NativeModules.ImageCropper = {
      ...originalImageCropper,
      convertVideoToGif: mockConvertVideoToGif,
      videoDuration: mockVideoDuration,
    };
    mockVideoDuration.mockResolvedValue( 30 );
    mockConvertVideoToGif.mockImplementation( async ( _uri, dest ) => `file://${dest}` );
    useStore.setState( {
      ...initialStoreState,
      groupedPhotos: [{ photos: [gifPhoto] }, { photos: [jpegPhoto] }],
    }, true );
  } );

  afterAll( ( ) => {
    NativeModules.ImageCropper = originalImageCropper;
  } );

  it( "is offered only for a GIF made from a video", ( ) => {
    renderComponent( <GroupPhotosContainer /> );

    expect( screen.getByTestId( `GroupPhotos.editGif.${GIF_URI}` ) ).toBeVisible( );
    expect( screen.queryByTestId( `GroupPhotos.editGif.${jpegPhoto.image.uri}` ) ).toBeNull( );
  } );

  it( "opens with the clip the video was imported with", async ( ) => {
    await openEditor( );

    expect( screen.getByTestId( "VideoGifEditor.start.time" ) ).toHaveTextContent( "0:00.0" );
    expect( screen.getByTestId( "VideoGifEditor.end.time" ) ).toHaveTextContent( "0:10.0" );
    expect( screen.getByTestId( "VideoGifEditor.fps.2" ) ).toBeChecked( );
  } );

  it( "replaces the GIF with one of the chosen range and frame rate", async ( ) => {
    await openEditor( );

    fireEvent.press( screen.getByTestId( "VideoGifEditor.start.later" ) );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.end.earlier" ) );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.fps.10" ) );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.save" ) );

    await waitFor( ( ) => expect( gifInStore( ).image.uri ).not.toBe( GIF_URI ) );
    const [uri, dest, options] = mockConvertVideoToGif.mock.calls
      .find( call => !call[2].maxDimension );
    expect( uri ).toBe( VIDEO_URI );
    expect( options.start ).toBeCloseTo( 0.1 );
    expect( options.duration ).toBeCloseTo( 9.8 );
    expect( options.fps ).toBe( 10 );
    expect( gifInStore( ) ).toMatchObject( {
      image: { uri: `file://${dest}`, key: GIF_URI, type: "image/gif" },
      croppable: false,
      originalDevicePhotoUri: VIDEO_URI,
      videoUri: VIDEO_URI,
      videoClip: { fps: 10 },
    } );
    expect( useStore.getState( ).groupedPhotos[1].photos[0] ).toBe( jpegPhoto );
    expect( useStore.getState( ).importedPhotoDeviceUriByLocalUri[`file://${dest}`] )
      .toBe( VIDEO_URI );
    await waitFor( ( ) => expect( screen.queryByTestId( "VideoGifEditor.save" ) ).toBeNull( ) );
  } );

  it( "previews the changed clip without changing the photo", async ( ) => {
    await openEditor( );
    expect( mockConvertVideoToGif ).not.toHaveBeenCalled( );

    fireEvent.press( screen.getByTestId( "VideoGifEditor.fps.5" ) );

    await waitFor( ( ) => expect( mockConvertVideoToGif ).toHaveBeenCalledTimes( 1 ) );
    expect( mockConvertVideoToGif.mock.calls[0][2] )
      .toMatchObject( { fps: 5, maxDimension: 320 } );
    await act( async ( ) => undefined );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.cancel" ) );
    expect( gifInStore( ) ).toBe( gifPhoto );
  } );

  it( "makes one preview at a time, skipping to the latest clip", async ( ) => {
    let finishFirst;
    mockConvertVideoToGif.mockImplementationOnce( ( _uri, dest ) => new Promise( resolve => {
      finishFirst = ( ) => resolve( `file://${dest}` );
    } ) );
    await openEditor( );
    const pressAndWait = async testID => {
      fireEvent.press( screen.getByTestId( testID ) );
      await act( ( ) => new Promise( resolve => { setTimeout( resolve, 350 ); } ) );
    };
    await pressAndWait( "VideoGifEditor.fps.5" );
    await pressAndWait( "VideoGifEditor.fps.10" );
    await pressAndWait( "VideoGifEditor.fps.15" );
    expect( mockConvertVideoToGif ).toHaveBeenCalledTimes( 1 );

    await act( async ( ) => finishFirst( ) );

    expect( mockConvertVideoToGif.mock.calls.map( call => call[2].fps ) ).toEqual( [5, 15] );
  } );

  it( "keeps the GIF and stays open when the new one can't be made", async ( ) => {
    jest.spyOn( Alert, "alert" ).mockImplementation( ( ) => undefined );
    mockConvertVideoToGif.mockRejectedValue( new Error( "no" ) );
    await openEditor( );

    fireEvent.press( screen.getByTestId( "VideoGifEditor.fps.5" ) );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.save" ) );

    await waitFor( ( ) => expect( Alert.alert ).toHaveBeenCalled( ) );
    expect( gifInStore( ) ).toBe( gifPhoto );
    expect( await screen.findByTestId( "VideoGifEditor.save" ) ).toBeEnabled( );
  } );
} );
