import { useRoute } from "@react-navigation/native";
import { act, screen, waitFor } from "@testing-library/react-native";
import ImageCropEditor from "components/SharedComponents/ImageCrop/ImageCropEditor";
import React from "react";
import fileExists from "sharedHelpers/fileExists";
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

jest.mock( "sharedHelpers/fileExists", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => Promise.resolve( true ) ),
} ) );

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

  // The startup sweep deletes a synced observation's files from photoUploads,
  // but the photo in Realm still has their paths
  describe( "an observation photo", ( ) => {
    const imageUri = "file:///document/directory/path/photoUploads/cropped.jpg";
    const savedCrop = {
      x: 0.1, y: 0.2, w: 0.3, h: 0.3,
    };

    beforeEach( ( ) => {
      enqueuePreload.mockClear( );
      useRoute.mockReturnValue( {
        params: { imageUri, context: "observationEdit", observationPhotoUuid: "op-1" },
      } );
      useStore.setState( {
        currentObservation: {
          observationPhotos: [{
            uuid: "op-1",
            photo: {
              url: "https://example.com/photos/1/square.jpg",
              localFilePath: "photoUploads/cropped.jpg",
              cropOriginalLocalFilePath: "photoUploads/1-crop-original.jpg",
              cropX: savedCrop.x,
              cropY: savedCrop.y,
              cropW: savedCrop.w,
              cropH: savedCrop.h,
            },
          }],
        },
      } );
    } );

    afterEach( ( ) => fileExists.mockImplementation( ( ) => Promise.resolve( true ) ) );

    it( "opens the uncropped original at its saved crop", async ( ) => {
      renderComponent( <ImageCropEditor /> );
      await waitFor( ( ) => expect( enqueuePreload ).toHaveBeenCalledWith(
        imageUri,
        expect.stringContaining( "1-crop-original.jpg" ),
        savedCrop,
      ) );
    } );

    it( "opens the cropped copy, without the old crop, if the original is gone", async ( ) => {
      fileExists.mockImplementation( uri => Promise.resolve( !uri.includes( "crop-original" ) ) );
      renderComponent( <ImageCropEditor /> );
      await waitFor( ( ) => expect( enqueuePreload ).toHaveBeenCalledWith(
        imageUri,
        expect.stringContaining( "photoUploads/cropped.jpg" ),
        null,
      ) );
    } );

    it( "opens the uploaded photo if every local file is gone", async ( ) => {
      fileExists.mockImplementation( ( ) => Promise.resolve( false ) );
      renderComponent( <ImageCropEditor /> );
      await waitFor( ( ) => expect( enqueuePreload ).toHaveBeenCalledWith(
        imageUri,
        "https://example.com/photos/1/original.jpg",
        null,
      ) );
    } );
  } );
} );
