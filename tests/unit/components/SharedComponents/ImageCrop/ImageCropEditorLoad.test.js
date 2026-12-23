import { exists } from "@dr.pogodin/react-native-fs";
import { useRoute } from "@react-navigation/native";
import { act, screen, waitFor } from "@testing-library/react-native";
import ImageCropEditor from "components/SharedComponents/ImageCrop/ImageCropEditor";
import React from "react";
import { enqueuePreload, preloadCache } from "sharedHelpers/imageCropPreload";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

const DISPLAY_URI = "file:///local_1.jpg";

const mockPreloadResult = {
  localUri: DISPLAY_URI,
  displayUri: DISPLAY_URI,
  size: { w: 100, h: 100 },
  crop: {
    x: 0, y: 0, w: 1, h: 1,
  },
};

// Models the real module: a cache callers read directly, and a loader that
// resolves from that cache when it already holds the URI. The first load is
// left hanging so the test controls when the cache gets filled.
jest.mock( "sharedHelpers/imageCropPreload", ( ) => {
  const cache = new Map( );
  return {
    preloadCache: cache,
    PRELOAD_LOOKAHEAD: 10,
    takeCropRequestedAt: jest.fn( ( ) => 0 ),
    enqueuePreload: jest.fn( uri => {
      const cached = cache.get( uri );
      if ( cached ) return Promise.resolve( cached );
      // A photo whose file holds no readable image: the real loader resolves
      // with nothing rather than throwing.
      if ( uri === "file:///unreadable.jpg" ) return Promise.resolve( null );
      return new Promise( ( ) => {} );
    } ),
  };
} );

jest.mock( "components/SharedComponents/ImageCrop/ImageCropView", ( ) => {
  const { Text: MockText } = jest.requireActual( "react-native" );
  const MockReact = jest.requireActual( "react" );
  return {
    __esModule: true,
    default: ( ) => MockReact.createElement( MockText, { testID: "ImageCropView" }, "cropper" ),
  };
} );

const initialStoreState = useStore.getState( );

describe( "ImageCropEditor loading the image to crop", ( ) => {
  beforeEach( ( ) => {
    useStore.setState( initialStoreState, true );
    preloadCache.clear( );
    useRoute.mockReturnValue( {
      params: { imageUri: DISPLAY_URI, context: "groupPhotos" },
    } );
  } );

  afterEach( ( ) => {
    preloadCache.clear( );
    useRoute.mockReturnValue( { params: {} } );
  } );

  // The load effect re-runs on any store write, and a re-run cancels the load
  // in flight. When that cancelled load is the one that filled the cache,
  // nothing is left to apply it, and the screen used to sit on its spinner for
  // good.
  it( "shows the cropper when a store change cancels the load that loaded it", async ( ) => {
    renderComponent( <ImageCropEditor /> );
    expect( screen.queryByTestId( "ImageCropView" ) ).toBeNull( );

    // The in-flight load lands, then a store write re-runs (and cancels) it
    preloadCache.set( DISPLAY_URI, mockPreloadResult );
    act( ( ) => {
      useStore.setState( {
        groupedPhotos: [{ photos: [{ image: { uri: DISPLAY_URI } }] }],
      } );
    } );

    expect( await screen.findByTestId( "ImageCropView" ) ).toBeTruthy( );
  } );

  // Its crop original is swept once it's uploaded, while Realm keeps the path
  it( "loads an uploaded photo whose crop original is gone", async ( ) => {
    exists.mockResolvedValue( false );
    const imageUri = "file:///photoUploads/cropped.jpg";
    useStore.setState( {
      currentObservation: {
        observationPhotos: [{
          uuid: "obs-photo",
          photo: {
            url: "https://example.com/1/square.jpg",
            localFilePath: imageUri,
            cropOriginalLocalFilePath: "photoUploads/original.jpg",
            cropX: 0.1,
            cropY: 0.1,
            cropW: 0.5,
            cropH: 0.5,
          },
        }],
      },
    } );
    useRoute.mockReturnValue( {
      params: { imageUri, context: "observationEdit", observationPhotoUuid: "obs-photo" },
    } );

    renderComponent( <ImageCropEditor /> );

    await waitFor( ( ) => expect( enqueuePreload ).toHaveBeenCalledWith(
      imageUri,
      "https://example.com/1/original.jpg",
      {
        x: 0, y: 0, w: 1, h: 1,
      },
    ) );
    exists.mockReset( );
  } );

  it( "says so when the photo can't be opened at all", async ( ) => {
    useRoute.mockReturnValue( {
      params: { imageUri: "file:///unreadable.jpg", context: "groupPhotos" },
    } );

    renderComponent( <ImageCropEditor /> );

    // Otherwise this is the same black screen and spinner as a photo still
    // loading, which never resolves and never says why.
    expect(
      await screen.findByText( "This photo could not be opened, so there is nothing to crop." ),
    ).toBeVisible( );
    expect( screen.getByText( "Go back" ) ).toBeVisible( );
  } );
} );
