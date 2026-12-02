import {
  addRemovedGroupPhotoUris,
  getRemovedGroupPhotoUris,
  onRemovedGroupPhotoUris,
  reloadRemovedGroupPhotoUris,
} from "sharedHelpers/removedGroupPhotoUris";
import { zustandStorage } from "stores/useStore";

const KEY = "removedGroupPhotoUris";
const COUNT_KEY = `${KEY}.chunks`;
const chunkKey = ( index: number ) => `${KEY}.chunk.${index}`;

const storedChunk = ( index: number ) => JSON.parse(
  zustandStorage.getItem( chunkKey( index ) ) as string,
);
const uris = ( from: number, to: number ) => Array.from(
  { length: to - from },
  ( _, i ) => `ph://${from + i}`,
);

describe( "removedGroupPhotoUris", ( ) => {
  beforeEach( ( ) => {
    jest.useFakeTimers( );
    zustandStorage.setItem( KEY, JSON.stringify( ["ph://A"] ) );
    zustandStorage.removeItem( COUNT_KEY );
    for ( let index = 0; index < 5; index += 1 ) zustandStorage.removeItem( chunkKey( index ) );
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

  it( "saves removals arriving together once, without rewriting the list", ( ) => {
    const setItem = jest.spyOn( zustandStorage, "setItem" );
    addRemovedGroupPhotoUris( ["ph://B"] );
    addRemovedGroupPhotoUris( ["ph://C", "ph://A"] );
    expect( setItem ).not.toHaveBeenCalled( );
    jest.advanceTimersByTime( 1000 );
    expect( setItem.mock.calls.map( ( [key] ) => key ) ).toEqual( [chunkKey( 0 ), COUNT_KEY] );
    expect( storedChunk( 0 ) ).toEqual( ["ph://B", "ph://C"] );
    expect( JSON.parse( zustandStorage.getItem( KEY ) as string ) ).toEqual( ["ph://A"] );
    setItem.mockRestore( );
  } );

  it( "doesn't save when nothing new was removed", ( ) => {
    const setItem = jest.spyOn( zustandStorage, "setItem" );
    addRemovedGroupPhotoUris( ["ph://A"] );
    jest.advanceTimersByTime( 1000 );
    expect( setItem ).not.toHaveBeenCalled( );
    setItem.mockRestore( );
  } );

  it( "rewrites only the last chunk, starting another when it's full", ( ) => {
    addRemovedGroupPhotoUris( uris( 0, 600 ) );
    jest.advanceTimersByTime( 1000 );
    expect( storedChunk( 0 ) ).toHaveLength( 500 );
    expect( storedChunk( 1 ) ).toEqual( uris( 500, 600 ) );

    const setItem = jest.spyOn( zustandStorage, "setItem" );
    addRemovedGroupPhotoUris( ["ph://new"] );
    jest.advanceTimersByTime( 1000 );
    expect( setItem.mock.calls.map( ( [key] ) => key ) ).toEqual( [chunkKey( 1 ), COUNT_KEY] );
    setItem.mockRestore( );

    reloadRemovedGroupPhotoUris( );
    expect( getRemovedGroupPhotoUris( ) ).toEqual( ["ph://A", ...uris( 0, 600 ), "ph://new"] );
  } );

  it( "returns the same array until the next removal", ( ) => {
    const first = getRemovedGroupPhotoUris( );
    expect( getRemovedGroupPhotoUris( ) ).toBe( first );
    addRemovedGroupPhotoUris( ["ph://B"] );
    expect( getRemovedGroupPhotoUris( ) ).not.toBe( first );
  } );

  it( "reads a list written directly again after a reload, keeping saved removals", ( ) => {
    addRemovedGroupPhotoUris( ["ph://B"] );
    jest.advanceTimersByTime( 1000 );
    zustandStorage.setItem( KEY, JSON.stringify( ["ph://Z"] ) );
    reloadRemovedGroupPhotoUris( );
    expect( getRemovedGroupPhotoUris( ) ).toEqual( ["ph://Z", "ph://B"] );
  } );

  it( "tells listeners about every removal", ( ) => {
    const listener = jest.fn( );
    const unsubscribe = onRemovedGroupPhotoUris( listener );
    addRemovedGroupPhotoUris( ["ph://B"] );
    expect( listener ).toHaveBeenCalledWith( ["ph://B"] );
    unsubscribe( );
  } );
} );
