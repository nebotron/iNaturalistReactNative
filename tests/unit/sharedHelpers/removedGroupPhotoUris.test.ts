import { exists, readDir } from "@dr.pogodin/react-native-fs";
import { usbStagingPath } from "appConstants/paths";
import { NativeModules } from "react-native";
import {
  addRemovedGroupPhotoUris,
  getRemovedGroupPhotoUris,
  onRemovedGroupPhotoUris,
  packUri,
  pruneRemovedGroupPhotoUris,
  reloadRemovedGroupPhotoUris,
  unpackUri,
} from "sharedHelpers/removedGroupPhotoUris";
import { zustandStorage } from "stores/useStore";

const KEY = "removedGroupPhotoUris";

const stored = ( ) => JSON.parse( zustandStorage.getItem( KEY ) as string );

describe( "removedGroupPhotoUris", ( ) => {
  beforeEach( ( ) => {
    jest.useFakeTimers( );
    zustandStorage.setItem( KEY, JSON.stringify( ["ph://A"] ) );
    reloadRemovedGroupPhotoUris( );
  } );

  afterEach( ( ) => {
    jest.useRealTimers( );
  } );

  it( "reads the stored list once, however many removals follow", ( ) => {
    const getItem = jest.spyOn( zustandStorage, "getItem" );
    addRemovedGroupPhotoUris( ["ph://B"] );
    addRemovedGroupPhotoUris( ["ph://C"] );
    expect( getRemovedGroupPhotoUris( ) ).toEqual( ["ph://A", "ph://B", "ph://C"] );
    expect( getItem.mock.calls.filter( ( [key] ) => key === KEY ) ).toHaveLength( 1 );
    getItem.mockRestore( );
  } );

  it( "saves removals arriving together once, in the same format", ( ) => {
    const setItem = jest.spyOn( zustandStorage, "setItem" );
    addRemovedGroupPhotoUris( ["ph://B"] );
    addRemovedGroupPhotoUris( ["ph://C", "ph://A"] );
    expect( setItem ).not.toHaveBeenCalled( );
    jest.advanceTimersByTime( 1000 );
    expect( setItem ).toHaveBeenCalledTimes( 1 );
    expect( stored( ) ).toEqual( ["ph://A", "ph://B", "ph://C"] );
    setItem.mockRestore( );
  } );

  it( "doesn't save when nothing new was removed", ( ) => {
    const setItem = jest.spyOn( zustandStorage, "setItem" );
    addRemovedGroupPhotoUris( ["ph://A"] );
    jest.advanceTimersByTime( 1000 );
    expect( setItem ).not.toHaveBeenCalled( );
    setItem.mockRestore( );
  } );

  it( "returns the same array until the next removal", ( ) => {
    const first = getRemovedGroupPhotoUris( );
    expect( getRemovedGroupPhotoUris( ) ).toBe( first );
    addRemovedGroupPhotoUris( ["ph://B"] );
    expect( getRemovedGroupPhotoUris( ) ).not.toBe( first );
  } );

  it( "reads a list written directly again after a reload", ( ) => {
    getRemovedGroupPhotoUris( );
    zustandStorage.setItem( KEY, JSON.stringify( ["ph://Z"] ) );
    reloadRemovedGroupPhotoUris( );
    expect( getRemovedGroupPhotoUris( ) ).toEqual( ["ph://Z"] );
  } );

  it( "tells listeners about every removal", ( ) => {
    const listener = jest.fn( );
    const unsubscribe = onRemovedGroupPhotoUris( listener );
    addRemovedGroupPhotoUris( ["ph://B"] );
    expect( listener ).toHaveBeenCalledWith( ["ph://B"] );
    unsubscribe( );
  } );

  const PH1 = "ph://ED7AC36B-A150-4C38-BB8C-B6D696F4F2ED/L0/001";
  const PH2 = "ph://00000000-0000-0000-0000-00000000000F/L0/001";

  it( "stores a Photos URI as 22 characters and reads it back exactly", ( ) => {
    expect( packUri( PH1 ) ).toHaveLength( 22 );
    expect( unpackUri( packUri( PH1 ) ) ).toBe( PH1 );
    expect( unpackUri( packUri( PH2 ) ) ).toBe( PH2 );
    addRemovedGroupPhotoUris( [PH1] );
    jest.advanceTimersByTime( 1000 );
    expect( stored( ) ).toEqual( ["ph://A", packUri( PH1 )] );
    reloadRemovedGroupPhotoUris( );
    expect( getRemovedGroupPhotoUris( ) ).toEqual( ["ph://A", PH1] );
  } );

  it( "leaves anything but an uppercase Photos URI as it is", ( ) => {
    const lower = PH1.toLowerCase( );
    expect( packUri( lower ) ).toBe( lower );
    expect( packUri( "file:///staged/IMG_1.CR3" ) ).toBe( "file:///staged/IMG_1.CR3" );
  } );

  const STAGED = `file://${usbStagingPath}/1733000000000_IMG_1.CR3`;
  const OLD_CONTAINER = "file:///var/mobile/Containers/Data/Application/"
    + "0F1E2D3C-4B5A-6978-8796-A5B4C3D2E1F0/Documents/usbStaging/1733000000000_IMG_1.CR3";

  it( "stores a staged photo by name and reads it back under this app container", ( ) => {
    expect( packUri( STAGED ) ).toBe( "usbStaging/1733000000000_IMG_1.CR3" );
    expect( unpackUri( packUri( OLD_CONTAINER ) ) ).toBe( STAGED );
    addRemovedGroupPhotoUris( [OLD_CONTAINER] );
    expect( getRemovedGroupPhotoUris( ) ).toEqual( ["ph://A", STAGED] );
    expect( addRemovedGroupPhotoUris( [STAGED] ) ).toEqual( [] );
    jest.advanceTimersByTime( 1000 );
    expect( stored( ) ).toEqual( ["ph://A", "usbStaging/1733000000000_IMG_1.CR3"] );
  } );

  it( "saves staged photos stored as whole paths again by name", ( ) => {
    zustandStorage.setItem( KEY, JSON.stringify( [OLD_CONTAINER] ) );
    reloadRemovedGroupPhotoUris( );
    expect( getRemovedGroupPhotoUris( ) ).toEqual( [STAGED] );
    jest.advanceTimersByTime( 1000 );
    expect( stored( ) ).toEqual( ["usbStaging/1733000000000_IMG_1.CR3"] );
  } );

  describe( "pruneRemovedGroupPhotoUris", ( ) => {
    const native = NativeModules as { ImageCropper?: { existingAssets?: jest.Mock } };
    const original = native.ImageCropper;

    afterEach( ( ) => {
      native.ImageCropper = original;
    } );

    it( "drops the photos no longer in the library and saves at once", async ( ) => {
      native.ImageCropper = { existingAssets: jest.fn( async ( ) => [PH2] ) };
      zustandStorage.setItem( KEY, JSON.stringify( [PH1, PH2, "file:///x.jpg"] ) );
      reloadRemovedGroupPhotoUris( );
      await pruneRemovedGroupPhotoUris( );
      expect( native.ImageCropper.existingAssets ).toHaveBeenCalledWith( [PH1, PH2] );
      expect( getRemovedGroupPhotoUris( ) ).toEqual( [PH2, "file:///x.jpg"] );
      expect( stored( ) ).toEqual( [packUri( PH2 ), "file:///x.jpg"] );
    } );

    it( "drops staged and local photos no longer on disk", async ( ) => {
      native.ImageCropper = undefined;
      const kept = `file://${usbStagingPath}/1733000000001_IMG_2.CR3`;
      ( readDir as jest.Mock ).mockResolvedValueOnce( [{ name: "1733000000001_IMG_2.CR3" }] );
      ( exists as jest.Mock ).mockResolvedValueOnce( false );
      zustandStorage.setItem( KEY, JSON.stringify( [OLD_CONTAINER, kept, "file:///gone.jpg"] ) );
      reloadRemovedGroupPhotoUris( );
      await pruneRemovedGroupPhotoUris( );
      expect( getRemovedGroupPhotoUris( ) ).toEqual( [kept] );
      expect( stored( ) ).toEqual( ["usbStaging/1733000000001_IMG_2.CR3"] );
    } );

    it( "keeps everything when Photos access isn't full", async ( ) => {
      native.ImageCropper = {
        existingAssets: jest.fn( async ( ) => { throw new Error( "PHOTOS_ACCESS_NOT_FULL" ); } ),
      };
      zustandStorage.setItem( KEY, JSON.stringify( [PH1] ) );
      reloadRemovedGroupPhotoUris( );
      await pruneRemovedGroupPhotoUris( );
      expect( getRemovedGroupPhotoUris( ) ).toEqual( [PH1] );
    } );
  } );
} );
