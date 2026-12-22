import { NativeModules, Platform } from "react-native";

const mockStore = new Map( );
const mockSet = jest.fn( ( key, value ) => { mockStore.set( key, value ); } );

jest.mock( "react-native-mmkv", ( ) => ( {
  MMKV: class {
    // eslint-disable-next-line class-methods-use-this
    getString( key ) { return mockStore.get( key ); }

    // eslint-disable-next-line class-methods-use-this
    set( key, value ) { mockSet( key, value ); }

    // eslint-disable-next-line class-methods-use-this
    delete( key ) { mockStore.delete( key ); }
  },
} ) );

const names = ( from, to ) => Array.from(
  { length: to - from },
  ( _unused, i ) => `DCIM/IMG_${from + i}.JPG`,
);

describe( "imported USB files", ( ) => {
  const listNewImages = jest.fn( async ( ) => ( { available: true, reason: "ok", images: [] } ) );
  let usbStorage;

  beforeEach( ( ) => {
    mockStore.clear( );
    jest.clearAllMocks( );
    Platform.OS = "ios";
    NativeModules.UsbStorage = { listNewImages, forgetFolder: jest.fn( ) };
    jest.isolateModules( ( ) => {
      usbStorage = jest.requireActual( "sharedHelpers/usbStorage" );
    } );
  } );

  const knownNames = async ( ) => {
    await usbStorage.listNewUsbImages( );
    return listNewImages.mock.calls.at( -1 )[0];
  };

  it( "knows every file marked one at a time, without rewriting the list for each", async ( ) => {
    mockStore.set( "importedNames", JSON.stringify( names( 0, 1000 ) ) );
    names( 1000, 1450 ).forEach( name => usbStorage.markUsbImagesImported( [name] ) );

    expect( await knownNames( ) ).toEqual( names( 0, 1450 ) );
    expect( mockSet.mock.calls.filter( ( [key] ) => key === "importedNames" ) ).toHaveLength( 2 );
  } );

  it( "forgets them all with the folder", async ( ) => {
    usbStorage.markUsbImagesImported( names( 0, 300 ) );
    usbStorage.markUsbImagesImported( names( 300, 301 ) );
    await usbStorage.forgetUsbFolder( );
    expect( await knownNames( ) ).toEqual( [] );
  } );
} );
