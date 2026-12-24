import { useRoute } from "@react-navigation/native";
import { act, screen, waitFor } from "@testing-library/react-native";
import ImageCropEditor from "components/SharedComponents/ImageCrop/ImageCropEditor";
import React from "react";
import Photo from "realmModels/Photo";
import { getAnimalCrop } from "sharedHelpers/animalCropLog";
import cropImageFile from "sharedHelpers/cropImageFile";
import useStore from "stores/useStore";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

const mockViewProps = { current: null };
jest.mock( "components/SharedComponents/ImageCrop/ImageCropView", ( ) => {
  const { Text: MockText } = jest.requireActual( "react-native" );
  const MockReact = jest.requireActual( "react" );
  return {
    __esModule: true,
    default: props => {
      mockViewProps.current = props;
      return MockReact.createElement( MockText, { testID: "ImageCropView" }, "cropper" );
    },
  };
} );

jest.mock( "sharedHelpers/imageCropPreload", ( ) => ( {
  preloadCache: new Map( ),
  PRELOAD_LOOKAHEAD: 10,
  releaseCropSource: jest.fn( ),
  takeCropRequestedAt: jest.fn( ( ) => 0 ),
  enqueuePreload: jest.fn( ( _uri, sourceUri ) => Promise.resolve( {
    localUri: sourceUri,
    displayUri: sourceUri,
    size: { w: 100, h: 100 },
    crop: {
      x: 0, y: 0, w: 1, h: 1,
    },
  } ) ),
} ) );

jest.mock( "sharedHelpers/cropImageFile", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => Promise.resolve( "file:///photoUploads/new.jpg" ) ),
} ) );
jest.mock( "sharedHelpers/imageFileSize", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => Promise.resolve( { w: 400, h: 400 } ) ),
} ) );

const mockEditLibraryPhoto = jest.fn( );
jest.mock( "sharedHelpers/editLibraryPhoto", ( ) => ( {
  __esModule: true,
  default: ( ...args ) => mockEditLibraryPhoto( ...args ),
} ) );

const savedCrop = {
  x: 0.1, y: 0.1, w: 0.5, h: 0.5,
};
const newCrop = {
  x: 0.2, y: 0.2, w: 0.4, h: 0.4,
};

const setUp = async ( photo, params, { stored = false } = {} ) => {
  const observation = factory( "LocalObservation", {
    observationPhotos: [{
      uuid: "photo-uuid",
      originalDevicePhotoUri: "ph://ASSET",
      photo,
    }],
  } );
  if ( stored ) {
    global.realm.write( ( ) => {
      global.realm.create( "Observation", {
        uuid: observation.uuid,
        _synced_at: new Date( 1000 ),
        _updated_at: new Date( 500 ),
        observationPhotos: observation.observationPhotos,
      }, "modified" );
    } );
  }
  useStore.setState( {
    observations: [observation],
    currentObservation: observation,
    currentObservationIndex: 0,
    unsavedChanges: false,
  } );
  useRoute.mockReturnValue( {
    params: {
      imageUri: Photo.getLocalPhotoUri( photo.localFilePath ),
      context: "observationEdit",
      observationPhotoUuid: "photo-uuid",
      ...params,
    },
  } );
  renderComponent( <ImageCropEditor /> );
  await screen.findByTestId( "ImageCropView" );
  return observation;
};

const editedPhoto = ( ) => useStore.getState( ).currentObservation.observationPhotos[0].photo;
const croppedPhoto = {
  localFilePath: "photoUploads/old.jpg",
  cropOriginalLocalFilePath: "photoUploads/original.jpg",
  cropX: savedCrop.x,
  cropY: savedCrop.y,
  cropW: savedCrop.w,
  cropH: savedCrop.h,
  cropBrightness: 2,
  _updated_at: new Date( ),
};

describe( "ImageCropEditor brightness while editing an observation", ( ) => {
  beforeEach( ( ) => {
    cropImageFile.mockClear( );
    mockEditLibraryPhoto.mockClear( );
    jest.spyOn( Photo, "resizeImageForUpload" ).mockImplementation( async uri => uri );
    jest.spyOn( Photo, "preserveCropOriginal" ).mockImplementation(
      async ( uri, photo ) => photo?.cropOriginalLocalFilePath ?? uri,
    );
  } );

  afterEach( ( ) => {
    jest.restoreAllMocks( );
    useRoute.mockReturnValue( { params: {} } );
  } );

  it( "starts a re-crop from the brightness already in the photo", async ( ) => {
    await setUp( croppedPhoto );
    expect( mockViewProps.current.initialBrightness ).toEqual( 2 );
  } );

  it( "brightens the photo from Add an ID, keeping its own crop", async ( ) => {
    const onCropSaved = jest.fn( );
    await setUp( croppedPhoto, { cvOnly: true, applyBrightness: true, onCropSaved } );
    expect( mockViewProps.current.initialBrightness ).toEqual( 1 );

    await act( ( ) => mockViewProps.current.onConfirm( newCrop, 1.5 ) );

    const newUri = Photo.getLocalPhotoUri( "photoUploads/new.jpg" );
    await waitFor( ( ) => expect( onCropSaved ).toHaveBeenCalledWith( newUri ) );
    expect( cropImageFile ).toHaveBeenCalledWith(
      Photo.getLocalPhotoUri( "photoUploads/original.jpg" ),
      savedCrop,
      400,
      400,
      undefined,
      3,
    );
    expect( Photo.displayLocalOrRemoteSquarePhoto( editedPhoto( ) ) ).toEqual( newUri );
    expect( editedPhoto( ) ).toMatchObject( { cropX: savedCrop.x, cropBrightness: 3 } );
    // Still framed the way the user framed it for computer vision
    // without zooming the grid in on it
    expect( getAnimalCrop( newUri ) ).toMatchObject( { ...newCrop, notForGrid: true } );
  } );

  it( "brightens a photo that was never cropped", async ( ) => {
    await setUp(
      { localFilePath: "photoUploads/old.jpg", _updated_at: new Date( ) },
      { cvOnly: true, applyBrightness: true },
    );
    await act( ( ) => mockViewProps.current.onConfirm( newCrop, 1.5 ) );
    expect( editedPhoto( ) ).toMatchObject( {
      localFilePath: "file:///photoUploads/new.jpg",
      cropW: 1,
      cropH: 1,
      cropBrightness: 1.5,
    } );
  } );

  it( "leaves the photo alone when only framing it for computer vision", async ( ) => {
    await setUp( croppedPhoto, { cvOnly: true, applyBrightness: true } );
    await act( ( ) => mockViewProps.current.onConfirm( newCrop, 1 ) );
    expect( cropImageFile ).not.toHaveBeenCalled( );
    expect( editedPhoto( ).localFilePath ).toEqual( croppedPhoto.localFilePath );
    expect( getAnimalCrop( Photo.getLocalPhotoUri( croppedPhoto.localFilePath ) ) )
      .toMatchObject( { ...newCrop, notForGrid: true } );
  } );

  it( "saves crop and brightness together from the edit screen", async ( ) => {
    await setUp( croppedPhoto );
    await act( ( ) => mockViewProps.current.onConfirm( newCrop, 1.5 ) );
    expect( editedPhoto( ) ).toMatchObject( {
      localFilePath: "file:///photoUploads/new.jpg",
      cropX: newCrop.x,
      cropBrightness: 1.5,
    } );
  } );

  it( "saves the edit to a stored observation without waiting for Save", async ( ) => {
    const { uuid } = await setUp( croppedPhoto, {}, { stored: true } );
    await act( ( ) => mockViewProps.current.onConfirm( newCrop, 1.5 ) );

    const stored = global.realm.objectForPrimaryKey( "Observation", uuid );
    const { photo } = stored.observationPhotos[0];
    expect( photo.localFilePath ).toEqual( "file:///photoUploads/new.jpg" );
    expect( photo.cropX ).toEqual( newCrop.x );
    expect( photo.cropBrightness ).toEqual( 1.5 );
    expect( Photo.hasLocalEdits( photo ) ).toEqual( true );
    // Waiting to upload
    expect( stored.needsSync( ) ).toEqual( true );
    expect( stored._updated_at.getTime( ) ).toBeGreaterThan( stored._synced_at.getTime( ) );
    expect( stored.needs_sync ).toEqual( true );
    // Nothing left to discard
    expect( useStore.getState( ).unsavedChanges ).toEqual( false );
  } );

  it( "leaves the edit of an observation that isn't stored yet unsaved", async ( ) => {
    const { uuid } = await setUp( croppedPhoto );
    await act( ( ) => mockViewProps.current.onConfirm( newCrop, 1.5 ) );
    expect( global.realm.objectForPrimaryKey( "Observation", uuid ) ).toBeNull( );
    expect( useStore.getState( ).unsavedChanges ).toEqual( true );
  } );

  it( "edits the photo library's copy the same way", async ( ) => {
    await setUp( croppedPhoto );
    await act( ( ) => mockViewProps.current.onConfirm( newCrop, 1.5 ) );
    expect( mockEditLibraryPhoto ).toHaveBeenCalledWith( {
      deviceUri: "ph://ASSET",
      originalUri: Photo.getLocalPhotoUri( "photoUploads/original.jpg" ),
      preferLibraryOriginal: true,
      crop: newCrop,
      brightness: 1.5,
    } );
  } );
} );
