import { CameraRoll } from "@react-native-camera-roll/camera-roll";
import { act } from "@testing-library/react-native";
import PhotoGallery from "components/PhotoImporter/PhotoGallery";
import React from "react";
import { listStagedPhotoNodes } from "sharedHelpers/usbStaging";
import useUsbImportProgress from "stores/usbImportProgress";
import { renderComponent } from "tests/helpers/render";

// The photo of each cell drawn
const mockDrawn = jest.fn( );
jest.mock( "components/PhotoImporter/DevicePhotoImage", ( ) => ( {
  __esModule: true,
  default: ( { uri } ) => {
    mockDrawn( uri );
    return null;
  },
} ) );
jest.mock( "sharedHelpers/usbStaging", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/usbStaging" ),
  isStagedPhotoScheduledForDeletion: ( ) => false,
  listStagedPhotoNodes: jest.fn( ),
} ) );

const uriOf = name => `file:///usb/${name}.JPG`;
// New nodes each time, as a listing gives. Far enough apart to be a section each.
const nodes = names => names.map( name => ( {
  id: "",
  type: "image",
  timestamp: 1_000_000 - name * 10_000,
  image: { uri: uriOf( name ), filename: `${1000 + name}_${name}.JPG`, fileSize: 1 },
} ) );

const drawn = ( ) => {
  const uris = [...new Set( mockDrawn.mock.calls.map( ( [uri] ) => uri ) )].sort( );
  mockDrawn.mockClear( );
  return uris;
};
const wait = ms => act( async ( ) => { await jest.advanceTimersByTimeAsync( ms ); } );
const copied = saved => act( ( ) => useUsbImportProgress.getState( ).setCounts( saved, 0 ) );

describe( "PhotoGallery during a USB import", ( ) => {
  const { getPhotos } = CameraRoll;

  beforeEach( async ( ) => {
    // Only these: with everything faked, the grid never settles
    jest.useFakeTimers( {
      doNotFake: [
        "cancelAnimationFrame", "nextTick", "performance", "queueMicrotask",
        "requestAnimationFrame", "setImmediate", "clearImmediate", "setInterval", "clearInterval",
      ],
    } );
    CameraRoll.getPhotos = jest.fn( async ( ) => ( {
      edges: [], page_info: { has_next_page: false },
    } ) );
    listStagedPhotoNodes.mockImplementation( async ( ) => nodes( [1, 2, 3] ) );
    act( ( ) => useUsbImportProgress.getState( ).start( 10 ) );
  } );

  afterEach( ( ) => {
    act( ( ) => useUsbImportProgress.getState( ).finish( ) );
    CameraRoll.getPhotos = getPhotos;
    jest.useRealTimers( );
  } );

  const open = async ( ) => {
    const view = renderComponent(
      <PhotoGallery maxPhotos={500} onCancel={jest.fn( )} onDone={jest.fn( )} />,
    );
    await wait( 1000 );
    listStagedPhotoNodes.mockClear( );
    return view;
  };

  it( "lists files copied close together once, and draws only the new ones", async ( ) => {
    await open( );
    // The one copied last is still being added to
    expect( drawn( ) ).toEqual( [1, 2].map( uriOf ) );

    copied( 4 );
    await wait( 400 );
    copied( 5 );
    expect( listStagedPhotoNodes ).not.toHaveBeenCalled( );
    listStagedPhotoNodes.mockImplementation( async ( ) => nodes( [1, 2, 3, 4, 5] ) );
    await wait( 600 );
    expect( listStagedPhotoNodes ).toHaveBeenCalledTimes( 1 );
    expect( drawn( ) ).toEqual( [3, 4].map( uriOf ) );
  } );

  it( "lists a file copied after the last listing, and the rest at the end", async ( ) => {
    await open( );
    copied( 4 );
    await wait( 1000 );
    copied( 5 );
    listStagedPhotoNodes.mockImplementation( async ( ) => nodes( [1, 2, 3, 4, 5] ) );
    await wait( 1000 );
    expect( listStagedPhotoNodes ).toHaveBeenCalledTimes( 2 );
    expect( drawn( ) ).toEqual( expect.arrayContaining( [3, 4].map( uriOf ) ) );

    act( ( ) => useUsbImportProgress.getState( ).finish( ) );
    await wait( 0 );
    expect( listStagedPhotoNodes ).toHaveBeenCalledTimes( 3 );
    expect( drawn( ) ).toEqual( [uriOf( 5 )] );
  } );

  it( "keeps the newer of two listings that finish out of order", async ( ) => {
    await open( );
    drawn( );
    let finishFirst;
    listStagedPhotoNodes.mockImplementationOnce( ( ) => new Promise( resolve => {
      finishFirst = ( ) => resolve( nodes( [1, 2, 3] ) );
    } ) );
    copied( 4 );
    await wait( 1000 );
    listStagedPhotoNodes.mockImplementation( async ( ) => nodes( [2, 3, 4] ) );
    act( ( ) => useUsbImportProgress.getState( ).finish( ) );
    await wait( 0 );
    expect( drawn( ) ).toEqual( [3, 4].map( uriOf ) );
    finishFirst( );
    await wait( 0 );
    // 1 was deleted, and doesn't come back
    expect( drawn( ) ).toEqual( [] );
  } );

  it( "stops listing once closed", async ( ) => {
    const { unmount } = await open( );
    copied( 4 );
    unmount( );
    await wait( 2000 );
    expect( listStagedPhotoNodes ).not.toHaveBeenCalled( );
  } );
} );
