import { useRoute } from "@react-navigation/native";
import { screen, waitFor } from "@testing-library/react-native";
import ImageCropEditor from "components/SharedComponents/ImageCrop/ImageCropEditor";
import React from "react";
import { copyLibraryOriginal } from "sharedHelpers/findLibraryOriginal";
import { preloadCache } from "sharedHelpers/imageCropPreload";
import {
  discardPreparedObservationPhotos,
  prepareObservationPhotoForCrop,
} from "sharedHelpers/observationPhotoCropPreload";
import prepareCropSource from "sharedHelpers/prepareCropSource";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

const IMAGE_URI = "file:///photoUploads/upload.jpg";
const ORIGINAL_PATH = "/inatCropSources/original.heic";

jest.mock( "sharedHelpers/findLibraryOriginal", ( ) => ( {
  copyLibraryOriginal: jest.fn( ),
} ) );
jest.mock( "sharedHelpers/prepareCropSource", ( ) => ( {
  __esModule: true,
  default: jest.fn( async ( _imageUri, sourceUri ) => ( {
    displayUri: sourceUri,
    size: { w: 6000, h: 4000 },
    crop: {
      x: 0, y: 0, w: 1, h: 1,
    },
  } ) ),
} ) );
jest.mock( "components/SharedComponents/ImageCrop/ImageCropView", ( ) => {
  const { Text: MockText } = jest.requireActual( "react-native" );
  const MockReact = jest.requireActual( "react" );
  return {
    __esModule: true,
    default: ( { sourceUri } ) => MockReact.createElement( MockText, null, sourceUri ),
  };
} );

const initialStoreState = useStore.getState( );

const renderEditor = params => {
  useRoute.mockReturnValue( {
    params: {
      imageUri: IMAGE_URI,
      context: "observationEdit",
      observationPhotoUuid: "photo-1",
      ...params,
    },
  } );
  renderComponent( <ImageCropEditor /> );
};

describe( "ImageCropEditor editing an observation's photo", ( ) => {
  beforeEach( ( ) => {
    useStore.setState( {
      ...initialStoreState,
      currentObservation: {
        observationPhotos: [{
          uuid: "photo-1",
          originalDevicePhotoUri: "ph://ASSET-1",
          photo: { localFilePath: "photoUploads/upload.jpg" },
        }],
      },
    }, true );
    preloadCache.clear( );
    prepareCropSource.mockClear( );
    copyLibraryOriginal.mockReset( ).mockResolvedValue( ORIGINAL_PATH );
  } );

  afterEach( ( ) => {
    useRoute.mockReturnValue( { params: {} } );
  } );

  it( "crops the photo library's original", async ( ) => {
    renderEditor( );
    expect( await screen.findByText( `file://${ORIGINAL_PATH}` ) ).toBeVisible( );
  } );

  it( "crops the observation's copy when the original is gone", async ( ) => {
    copyLibraryOriginal.mockResolvedValue( null );
    renderEditor( );
    expect( await screen.findByText( /photoUploads\/upload\.jpg$/ ) ).toBeVisible( );
  } );

  it( "doesn't reuse an earlier load of the observation's copy", async ( ) => {
    preloadCache.set( IMAGE_URI, {
      localUri: IMAGE_URI,
      displayUri: IMAGE_URI,
      size: { w: 2048, h: 1365 },
      crop: {
        x: 0, y: 0, w: 1, h: 1,
      },
    } );
    renderEditor( );
    expect( await screen.findByText( `file://${ORIGINAL_PATH}` ) ).toBeVisible( );
  } );

  describe( "prepared when the photo was opened", ( ) => {
    const obsPhoto = {
      uuid: "photo-1",
      originalDevicePhotoUri: "ph://ASSET-1",
      photo: { localFilePath: "photoUploads/upload.jpg" },
    };
    const prepare = async ( ) => {
      preloadCache.clear( );
      prepareObservationPhotoForCrop( obsPhoto );
      await waitFor( ( ) => expect( preloadCache.size ).toBe( 1 ) );
      return [...preloadCache.keys( )][0];
    };

    afterEach( ( ) => discardPreparedObservationPhotos( ) );

    it( "isn't loaded again", async ( ) => {
      const imageUri = await prepare( );
      renderEditor( { imageUri } );
      expect( await screen.findByText( `file://${ORIGINAL_PATH}` ) ).toBeVisible( );
      expect( prepareCropSource ).toHaveBeenCalledTimes( 1 );
    } );

    it( "is loaded again if the photo was edited since", async ( ) => {
      const imageUri = await prepare( );
      useStore.setState( {
        currentObservation: {
          observationPhotos: [{ ...obsPhoto, originalDevicePhotoUri: "ph://ASSET-2" }],
        },
      } );
      copyLibraryOriginal.mockResolvedValue( "/inatCropSources/edited.heic" );
      renderEditor( { imageUri } );
      expect( await screen.findByText( "file:///inatCropSources/edited.heic" ) ).toBeVisible( );
    } );
  } );

  it( "leaves a crop for computer vision on the observation's copy", async ( ) => {
    renderEditor( { cvOnly: true } );
    await waitFor( ( ) => expect( prepareCropSource ).toHaveBeenCalled( ) );
    expect( copyLibraryOriginal ).not.toHaveBeenCalled( );
  } );
} );
