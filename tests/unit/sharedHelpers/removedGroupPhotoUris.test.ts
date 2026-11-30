import {
  addRemovedGroupPhotoUris,
  getRemovedGroupPhotoUris,
  onRemovedGroupPhotoUris,
  reloadRemovedGroupPhotoUris,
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
} );
