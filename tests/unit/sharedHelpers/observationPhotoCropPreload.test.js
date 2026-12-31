import { downloadFile, exists } from "@dr.pogodin/react-native-fs";
import { copyLibraryOriginal } from "sharedHelpers/findLibraryOriginal";
import { preloadCache } from "sharedHelpers/imageCropPreload";
import {
  discardPreparedObservationPhotos,
  observationPhotoCropSource,
  prepareObservationPhotoForCrop,
  takePreparedObservationPhoto,
} from "sharedHelpers/observationPhotoCropPreload";
import prepareCropSource from "sharedHelpers/prepareCropSource";
import { unlink } from "sharedHelpers/util";

const mockOriginal = "/inatCropSources/original.heic";
jest.mock( "appConstants/paths", ( ) => ( {
  ...jest.requireActual( "appConstants/paths" ),
  cropSourcesPath: "/inatCropSources",
} ) );
jest.mock( "sharedHelpers/findLibraryOriginal", ( ) => ( { copyLibraryOriginal: jest.fn( ) } ) );
jest.mock( "sharedHelpers/util", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/util" ),
  unlink: jest.fn( async ( ) => undefined ),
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

const obsPhoto = {
  uuid: "photo-1",
  originalDevicePhotoUri: "ph://ASSET-1",
  photo: { localFilePath: "photoUploads/upload.jpg" },
};
const settle = ( ) => new Promise( resolve => { setTimeout( resolve, 20 ); } );

let imageUri;
const take = photo => takePreparedObservationPhoto(
  imageUri,
  observationPhotoCropSource( photo, imageUri ),
);

describe( "observationPhotoCropPreload", ( ) => {
  beforeEach( async ( ) => {
    discardPreparedObservationPhotos( );
    await settle( );
    preloadCache.clear( );
    unlink.mockClear( );
    prepareCropSource.mockClear( );
    copyLibraryOriginal.mockReset( ).mockResolvedValue( mockOriginal );
    prepareObservationPhotoForCrop( obsPhoto );
    await settle( );
    [imageUri] = [...preloadCache.keys( )];
  } );

  it( "prepares the library's original for the editor", ( ) => {
    expect( preloadCache.get( imageUri ).localUri ).toBe( `file://${mockOriginal}` );
    expect( take( obsPhoto ) ).toBe( true );
  } );

  // The library has the video a GIF was made from
  it( "prepares a GIF from the observation's own copy", async ( ) => {
    copyLibraryOriginal.mockClear( );
    prepareObservationPhotoForCrop( {
      ...obsPhoto, uuid: "gif-1", photo: { localFilePath: "photoUploads/clip.gif" },
    } );
    await settle( );
    const gifUri = [...preloadCache.keys( )].find( uri => uri.endsWith( ".gif" ) );
    expect( preloadCache.get( gifUri ).displayUri ).toBe( gifUri );
    expect( copyLibraryOriginal ).not.toHaveBeenCalled( );
  } );

  it( "isn't used for a photo cropped since", ( ) => {
    const cropped = {
      ...obsPhoto,
      photo: { ...obsPhoto.photo, cropOriginalLocalFilePath: "photoUploads/original.jpg" },
    };
    expect( take( cropped ) ).toBe( false );
  } );

  it( "is only used once", ( ) => {
    take( obsPhoto );
    expect( take( obsPhoto ) ).toBe( false );
  } );

  it( "deletes the files of a photo that wasn't cropped", ( ) => {
    discardPreparedObservationPhotos( );
    expect( preloadCache.has( imageUri ) ).toBe( false );
    expect( unlink ).toHaveBeenCalledWith( mockOriginal );
  } );

  it( "records everywhere the photo was looked for", async ( ) => {
    discardPreparedObservationPhotos( );
    copyLibraryOriginal.mockImplementation( async ( _query, _base, noteOrigin ) => {
      noteOrigin( "libraryFailed" );
      return null;
    } );
    exists.mockResolvedValue( false );
    downloadFile.mockReturnValue( { promise: Promise.resolve( { statusCode: 200 } ) } );
    const url = "https://static.inaturalist.org/photos/5/original.jpg";
    prepareObservationPhotoForCrop( { ...obsPhoto, photo: { url } } );
    await settle( );
    exists.mockResolvedValue( true );
    const [result] = [...preloadCache.values( )];
    expect( result.timing.origin ).toBe( "libraryFailed>download" );
  } );

  it( "leaves the editor's files alone once it has them", ( ) => {
    take( obsPhoto );
    discardPreparedObservationPhotos( );
    expect( preloadCache.has( imageUri ) ).toBe( true );
    expect( unlink ).not.toHaveBeenCalled( );
  } );

  describe( "closed while still loading", ( ) => {
    let finishExport;
    beforeEach( async ( ) => {
      discardPreparedObservationPhotos( );
      unlink.mockClear( );
      copyLibraryOriginal.mockReturnValue( new Promise( resolve => { finishExport = resolve; } ) );
      prepareObservationPhotoForCrop( obsPhoto );
      await settle( );
      discardPreparedObservationPhotos( );
    } );

    it( "deletes the files once they've landed", async ( ) => {
      finishExport( mockOriginal );
      await settle( );
      expect( preloadCache.has( imageUri ) ).toBe( false );
      expect( unlink ).toHaveBeenCalledWith( mockOriginal );
    } );

    it( "keeps them if the photo is opened again meanwhile", async ( ) => {
      prepareObservationPhotoForCrop( obsPhoto );
      finishExport( mockOriginal );
      await settle( );
      expect( unlink ).not.toHaveBeenCalled( );
      expect( take( obsPhoto ) ).toBe( true );
    } );
  } );
} );
