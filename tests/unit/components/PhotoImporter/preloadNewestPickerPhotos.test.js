import { CameraRoll, iosReadGalleryPermission } from "@react-native-camera-roll/camera-roll";
import {
  preloadNewestPickerPhotos,
  preparePickerAfterImport,
} from "components/PhotoImporter/helpers/preloadNewestPickerPhotos";
import { Platform } from "react-native";

const mockPreload = jest.fn( );
const mockClear = jest.fn( async ( ) => undefined );
jest.mock( "sharedHelpers/imageCropPreload", ( ) => ( {
  clearCropSources: ( ...args ) => mockClear( ...args ),
  PRELOAD_LOOKAHEAD: 2,
} ) );
jest.mock( "sharedHelpers/pickerCropPreload", ( ) => ( {
  canPreloadPickerPhoto: uri => uri.startsWith( "ph://" ) || uri.startsWith( "file://" ),
  preloadPickerPhoto: ( ...args ) => mockPreload( ...args ),
} ) );

const mockUploaded = new Set( );
const mockOnObservations = [];
let mockHeld = false;
jest.mock( "sharedHelpers/importedOriginals", ( ) => ( {
  areImportedOriginalsHeld: ( ) => mockHeld,
} ) );
jest.mock( "sharedHelpers/duplicateUploadedDevicePhotos", ( ) => ( {
  getDevicePhotoUrisOnObservations: ( ) => mockOnObservations,
  getPreviouslyUploadedDevicePhotoUrisSet: ( ) => mockUploaded,
} ) );

const mockRemoved = [];
jest.mock( "sharedHelpers/removedGroupPhotoUris", ( ) => ( {
  getRemovedGroupPhotoUris: ( ) => mockRemoved,
} ) );

const mockStaged = [];
const mockScheduled = new Set( );
jest.mock( "sharedHelpers/usbStaging", ( ) => ( {
  devicePhotoKey: uri => uri,
  isStagedPhotoScheduledForDeletion: uri => ( uri.startsWith( "file:///usb/" )
    ? mockScheduled.has( uri )
    : null ),
  listStagedPhotoNodes: async ( ) => mockStaged,
} ) );

jest.mock( "@react-native-camera-roll/camera-roll", ( ) => ( {
  CameraRoll: { getPhotos: jest.fn( ) },
  iosReadGalleryPermission: jest.fn( ),
} ) );

const libraryNode = ( id, timestamp, filename = `${id}.HEIC`, type = "image" ) => ( {
  id, timestamp, type, image: { uri: `ph://${id}`, filename },
} );

const realm = { isClosed: false };

describe( "preloadNewestPickerPhotos", ( ) => {
  const originalOS = Platform.OS;

  beforeAll( ( ) => {
    Platform.OS = "ios";
  } );

  afterAll( ( ) => {
    Platform.OS = originalOS;
  } );

  beforeEach( ( ) => {
    mockPreload.mockClear( );
    mockClear.mockClear( );
    CameraRoll.getPhotos.mockReset( );
    mockUploaded.clear( );
    mockOnObservations.length = 0;
    mockHeld = false;
    mockRemoved.length = 0;
    mockStaged.length = 0;
    mockScheduled.clear( );
    iosReadGalleryPermission.mockResolvedValue( "granted" );
    CameraRoll.getPhotos.mockResolvedValue( {
      edges: [
        libraryNode( "NEWEST", 300 ),
        libraryNode( "GIF", 250, "anim.gif" ),
        libraryNode( "UPLOADED", 200 ),
        libraryNode( "OLDER", 100 ),
      ].map( node => ( { node } ) ),
    } );
  } );

  it( "prepares the newest photos the picker shows, skipping imported ones and GIFs", async ( ) => {
    mockUploaded.add( "ph://UPLOADED" );
    await preloadNewestPickerPhotos( realm );
    expect( mockPreload.mock.calls.map( ( [uri] ) => uri ) )
      .toEqual( ["ph://NEWEST", "ph://OLDER"] );
  } );

  it( "skips photos removed from an earlier import", async ( ) => {
    mockRemoved.push( "ph://NEWEST" );
    await preloadNewestPickerPhotos( realm );
    expect( mockPreload.mock.calls.map( ( [uri] ) => uri ) )
      .toEqual( ["ph://UPLOADED", "ph://OLDER"] );
  } );

  it( "merges staged SD card photos in by time", async ( ) => {
    mockStaged.push( {
      id: "", timestamp: 250, type: "image", image: { uri: "file:///usb/A.JPG", filename: "A.JPG" },
    } );
    await preloadNewestPickerPhotos( realm );
    expect( mockPreload.mock.calls.map( ( [uri] ) => uri ) )
      .toEqual( ["ph://NEWEST", "file:///usb/A.JPG"] );
  } );

  it( "skips staged photos on an observation or scheduled for deletion", async ( ) => {
    ["IMPORT_CUT_SHORT", "ON_OBSERVATION", "SCHEDULED"].forEach( name => mockStaged.push( {
      id: "",
      timestamp: 400,
      type: "image",
      image: { uri: `file:///usb/${name}.JPG`, filename: `${name}.JPG` },
    } ) );
    mockUploaded.add( "file:///usb/IMPORT_CUT_SHORT.JPG" );
    mockOnObservations.push( "file:///usb/ON_OBSERVATION.JPG" );
    mockScheduled.add( "file:///usb/SCHEDULED.JPG" );
    await preloadNewestPickerPhotos( realm );
    expect( mockPreload.mock.calls.map( ( [uri] ) => uri ) )
      .toEqual( ["file:///usb/IMPORT_CUT_SHORT.JPG", "ph://NEWEST"] );
  } );

  it( "skips staged photos whose import is still being saved", async ( ) => {
    mockStaged.push( {
      id: "", timestamp: 400, type: "image", image: { uri: "file:///usb/A.JPG", filename: "A.JPG" },
    } );
    mockUploaded.add( "file:///usb/A.JPG" );
    mockHeld = true;
    await preloadNewestPickerPhotos( realm );
    expect( mockPreload.mock.calls.map( ( [uri] ) => uri ) )
      .toEqual( ["ph://NEWEST", "ph://UPLOADED"] );
  } );

  it( "doesn't read the library without access, and never asks for it", async ( ) => {
    iosReadGalleryPermission.mockResolvedValue( "not-determined" );
    mockStaged.push( {
      id: "", timestamp: 1, type: "image", image: { uri: "file:///usb/B.JPG", filename: "B.JPG" },
    } );
    await preloadNewestPickerPhotos( realm );
    expect( CameraRoll.getPhotos ).not.toHaveBeenCalled( );
    expect( mockPreload.mock.calls.map( ( [uri] ) => uri ) ).toEqual( ["file:///usb/B.JPG"] );
  } );

  it( "keeps what it's about to prepare when it clears up after an import", async ( ) => {
    mockUploaded.add( "ph://UPLOADED" );
    await preparePickerAfterImport( realm, ( ) => false );
    expect( mockClear ).toHaveBeenCalledWith( ["ph://NEWEST", "ph://OLDER"] );
    expect( mockPreload.mock.calls.map( ( [uri] ) => uri ) )
      .toEqual( ["ph://NEWEST", "ph://OLDER"] );
    expect( mockClear.mock.invocationCallOrder[0] )
      .toBeLessThan( mockPreload.mock.invocationCallOrder[0] );
  } );

  it( "clears nothing while another import is under way", async ( ) => {
    await preparePickerAfterImport( realm, ( ) => true );
    expect( mockClear ).not.toHaveBeenCalled( );
    expect( mockPreload ).toHaveBeenCalledTimes( 2 );
  } );

  it( "still clears up when the photo library can't be read", async ( ) => {
    CameraRoll.getPhotos.mockRejectedValue( new Error( "no library" ) );
    await preparePickerAfterImport( realm, ( ) => false );
    expect( mockClear ).toHaveBeenCalledWith( [] );
  } );
} );
