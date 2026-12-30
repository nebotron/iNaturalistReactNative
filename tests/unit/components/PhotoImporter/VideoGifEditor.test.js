import {
  act, fireEvent, screen, waitFor,
} from "@testing-library/react-native";
import { videoLibraryPath } from "appConstants/paths";
import GroupPhotosContainer from "components/PhotoImporter/GroupPhotosContainer";
import initI18next from "i18n/initI18next";
import React from "react";
import { Alert, NativeModules } from "react-native";
import { getByGestureTestId } from "react-native-gesture-handler/jest-utils";
import cropImageFile from "sharedHelpers/cropImageFile";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHelpers/cropImageFile", ( ) => jest.fn(
  async ( ) => "file:///photoUploads/cropped-again.gif",
) );

const mockConvertVideoToGif = jest.fn( );
const mockVideoDuration = jest.fn( );
const originalImageCropper = NativeModules.ImageCropper;

const GIF_URI = `file://${videoLibraryPath}/gif-1.gif`;
const VIDEO_URI = "ph://VIDEO-1";

const gifPhoto = {
  image: { uri: GIF_URI, type: "image/gif" },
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
  // 10 points a second for the 30 s video, between two 16 point handles
  fireEvent( screen.getByTestId( "VideoTrimmer" ), "layout", {
    nativeEvent: { layout: { width: 332 } },
  } );
  // The gesture is re-registered, now enabled, in a microtask
  await act( async ( ) => undefined );
};

const FRAME_MS = 32;
const wait = ms => act( ( ) => new Promise( resolve => { setTimeout( resolve, ms ); } ) );

const touch = async ( handlerName, x ) => {
  await act( async ( ) => getByGestureTestId( "VideoTrimmer" ).handlers[handlerName]( { x } ) );
  await wait( FRAME_MS );
};

const nudge = ( testID, actionName ) => fireEvent(
  screen.getByTestId( testID ),
  "accessibilityAction",
  { nativeEvent: { actionName } },
);

const player = ( ) => screen.getByTestId( "VideoGifEditor.player" ).props;
const filmstrip = ( ) => screen.getByTestId( "VideoTrimmer.filmstrip" ).props;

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

    nudge( "VideoTrimmer.start", "increment" );
    nudge( "VideoTrimmer.end", "decrement" );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.fps.10" ) );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.save" ) );

    await waitFor( ( ) => expect( gifInStore( ).image.uri ).not.toBe( GIF_URI ) );
    expect( mockConvertVideoToGif ).toHaveBeenCalledTimes( 1 );
    const [uri, dest, options] = mockConvertVideoToGif.mock.calls[0];
    expect( uri ).toBe( VIDEO_URI );
    expect( options.start ).toBeCloseTo( 0.1 );
    expect( options.duration ).toBeCloseTo( 9.8 );
    expect( options.fps ).toBe( 10 );
    expect( gifInStore( ) ).toMatchObject( {
      image: { uri: `file://${dest}`, key: GIF_URI, type: "image/gif" },
      originalDevicePhotoUri: VIDEO_URI,
      videoUri: VIDEO_URI,
      videoClip: { fps: 10 },
    } );
    expect( useStore.getState( ).groupedPhotos[1].photos[0] ).toBe( jpegPhoto );
    expect( useStore.getState( ).importedPhotoDeviceUriByLocalUri[`file://${dest}`] )
      .toBe( VIDEO_URI );
    await waitFor( ( ) => expect( screen.queryByTestId( "VideoGifEditor.save" ) ).toBeNull( ) );
  } );

  it( "crops the new GIF as the old one was", async ( ) => {
    const crop = {
      x: 0.25, y: 0.5, w: 0.5, h: 0.5,
    };
    NativeModules.ImageCropper = {
      ...NativeModules.ImageCropper,
      imageSize: jest.fn( async ( ) => ( { width: 400, height: 200 } ) ),
    };
    useStore.setState( {
      groupedPhotos: [{
        photos: [{
          ...gifPhoto,
          image: {
            ...gifPhoto.image, uri: "file:///photoUploads/old.gif", key: GIF_URI, crop,
          },
        }],
      }],
    } );
    renderComponent( <GroupPhotosContainer /> );
    fireEvent.press( screen.getByTestId( /GroupPhotos.editGif/ ) );
    await screen.findByTestId( "VideoGifEditor.start.time" );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.fps.5" ) );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.save" ) );

    await waitFor( ( ) => expect( gifInStore( ).videoClip?.fps ).toBe( 5 ) );
    const newGif = `file://${mockConvertVideoToGif.mock.calls[0][1]}`;
    expect( cropImageFile ).toHaveBeenCalledWith( newGif, crop, 400, 200, undefined, 1 );
    const { image } = gifInStore( );
    expect( image ).toMatchObject( { key: GIF_URI, crop } );
    expect( image.uri ).toBe( "file:///photoUploads/cropped-again.gif" );
    expect( image.cropOriginalUri ).toMatch( /\.gif$/ );
    expect( useStore.getState( ).importedPhotoDeviceUriByLocalUri[image.uri] ).toBe( VIDEO_URI );
  } );

  it( "plays the changed clip without changing the photo", async ( ) => {
    await openEditor( );
    expect( player( ) ).toMatchObject( {
      uri: VIDEO_URI, clipStart: 0, clipEnd: 10, frameRate: 2, playing: true,
    } );

    fireEvent.press( screen.getByTestId( "VideoGifEditor.fps.5" ) );

    expect( player( ) ).toMatchObject( { frameRate: 5, playing: true } );
    fireEvent.press( screen.getByTestId( "VideoGifEditor.cancel" ) );
    expect( mockConvertVideoToGif ).not.toHaveBeenCalled( );
    expect( gifInStore( ) ).toBe( gifPhoto );
  } );

  it( "shows the frame at a handle while it's dragged, then plays the clip", async ( ) => {
    await openEditor( );

    // On the start handle, 6 points left of the clip's edge
    await touch( "onStart", 10 );
    expect( player( ) ).toMatchObject( { playing: false, seconds: 0 } );
    await touch( "onUpdate", 40 );
    expect( player( ) ).toMatchObject( { playing: false } );
    expect( player( ).seconds ).toBeCloseTo( 3 );
    expect( screen.getByTestId( "VideoGifEditor.start.time" ) ).toHaveTextContent( "0:03.0" );
    expect( screen.getByTestId( "VideoGifEditor.duration" ) ).toHaveTextContent( "0:07.0" );
    await touch( "onFinalize", 40 );
    expect( player( ).playing ).toBe( true );
    expect( player( ).clipStart ).toBeCloseTo( 3 );

    await touch( "onStart", 116 );
    await touch( "onUpdate", 96 );
    expect( player( ).seconds ).toBeCloseTo( 8 );
    expect( screen.getByTestId( "VideoGifEditor.end.time" ) ).toHaveTextContent( "0:08.0" );
    await touch( "onFinalize", 96 );
  } );

  it( "scrubs within the clip, leaving it as it was", async ( ) => {
    await openEditor( );

    await touch( "onStart", 66 );
    expect( player( ) ).toMatchObject( { playing: false, seconds: 5 } );
    await touch( "onUpdate", 300 );
    expect( player( ) ).toMatchObject( {
      playing: false, seconds: 10, clipStart: 0, clipEnd: 10,
    } );
    await touch( "onFinalize", 300 );
  } );

  it( "zooms the strip in around a handle that's held still", async ( ) => {
    await openEditor( );
    expect( filmstrip( ) ).toMatchObject( { windowStart: 0, windowEnd: 30 } );

    await touch( "onStart", 116 );
    await wait( 550 );
    const { windowStart, windowEnd } = filmstrip( );
    expect( windowEnd - windowStart ).toBeCloseTo( 5 );
    // 60 points a second now, from the same place under the finger
    await touch( "onUpdate", 110 );
    expect( player( ).seconds ).toBeCloseTo( 9.9 );

    await touch( "onFinalize", 110 );
    expect( filmstrip( ) ).toMatchObject( { windowStart: 0, windowEnd: 30 } );
  } );

  it( "pauses on the frame it has reached, and stays paused after a drag", async ( ) => {
    await openEditor( );
    act( ( ) => player( ).onClipTime( { nativeEvent: { seconds: 4 } } ) );
    await wait( FRAME_MS );

    fireEvent.press( screen.getByTestId( "VideoGifEditor.play" ) );
    expect( player( ) ).toMatchObject( { playing: false, seconds: 4 } );

    await touch( "onStart", 86 );
    await touch( "onFinalize", 86 );
    expect( player( ) ).toMatchObject( { playing: false, seconds: 7 } );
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
