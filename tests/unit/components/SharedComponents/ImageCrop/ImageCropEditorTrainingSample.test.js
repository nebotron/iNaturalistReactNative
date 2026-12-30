import { useRoute } from "@react-navigation/native";
import { act, waitFor } from "@testing-library/react-native";
import { frameUncroppedGroupPhotos } from "components/PhotoImporter/helpers/groupPhotoCrops";
import ImageCropEditor from "components/SharedComponents/ImageCrop/ImageCropEditor";
import React from "react";
import { preloadCache, releaseCropSource } from "sharedHelpers/imageCropPreload";
import { saveImportCrop } from "sharedHelpers/importCropSamples";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

const URI = "file:///imported.jpg";
const START = {
  x: 0.1, y: 0.1, w: 0.5, h: 0.5,
};
const CROP = {
  x: 0.2, y: 0.2, w: 0.5, h: 0.5,
};
const detection = { crop: START, confidence: 0.9 };

jest.mock( "sharedHelpers/importCropSamples", ( ) => ( {
  saveImportCrop: jest.fn( ( ) => Promise.resolve( ) ),
} ) );
jest.mock( "sharedHelpers/cropImageFile", ( ) => ( {
  __esModule: true,
  default: jest.fn( async ( ) => "file:///cropped.jpg" ),
} ) );
jest.mock( "sharedHelpers/imageFileSize", ( ) => ( {
  __esModule: true,
  default: jest.fn( async ( ) => ( { w: 100, h: 100 } ) ),
} ) );
jest.mock( "sharedHelpers/ensureLocalImageForCrop", ( ) => ( {
  __esModule: true,
  default: jest.fn( async uri => uri ),
} ) );
jest.mock( "sharedHelpers/useSubjectDetectionForUri", ( ) => ( {
  resolveSubjectDetectionForUri: jest.fn( async ( ) => ( {
    crop: {
      x: 0.1, y: 0.1, w: 0.5, h: 0.5,
    },
    confidence: 0.9,
  } ) ),
} ) );
jest.mock( "sharedHelpers/imageCropPreload", ( ) => {
  const cache = new Map( );
  return {
    preloadCache: cache,
    PRELOAD_LOOKAHEAD: 10,
    releaseCropSource: jest.fn( ),
    takeCropRequestedAt: jest.fn( ( ) => 0 ),
    enqueuePreload: jest.fn( async uri => cache.get( uri ) ),
  };
} );
const mockViewProps = { current: null };
jest.mock( "components/SharedComponents/ImageCrop/ImageCropView", ( ) => ( {
  __esModule: true,
  default: props => {
    mockViewProps.current = props;
    return null;
  },
} ) );

describe( "detector training samples", ( ) => {
  beforeEach( ( ) => {
    saveImportCrop.mockClear( );
    releaseCropSource.mockClear( );
  } );

  it( "keeps a crop confirmed while importing, then lets its source go", async ( ) => {
    useRoute.mockReturnValue( { params: { context: "groupPhotos", imageUri: URI } } );
    useStore.setState( {
      groupedPhotos: [{
        photos: [{
          image: { uri: URI, timestamp: "1790000000" },
          originalDevicePhotoUri: "ph://asset",
        }],
      }],
    } );
    preloadCache.set( URI, {
      localUri: URI, displayUri: URI, size: { w: 100, h: 100 }, crop: START, detection,
    } );
    renderComponent( <ImageCropEditor /> );
    await act( ( ) => mockViewProps.current.onConfirm( CROP, 1, false ) );

    await waitFor( ( ) => expect( releaseCropSource ).toHaveBeenCalled( ) );
    expect( saveImportCrop ).toHaveBeenCalledWith( expect.objectContaining( {
      photoKey: "ph://asset",
      sourceUri: URI,
      crop: CROP,
      startCrop: START,
      detection,
      uploadSized: false,
      takenAt: 1790000000,
    } ) );
  } );

  it( "never keeps a crop the detector made by itself", async ( ) => {
    const { photos } = await frameUncroppedGroupPhotos( { photos: [{ image: { uri: URI } }] } );

    expect( photos[0].image.crop ).toEqual( START );
    expect( saveImportCrop ).not.toHaveBeenCalled( );
  } );
} );
