import { exists } from "@dr.pogodin/react-native-fs";
import { act, renderHook } from "@testing-library/react-native";
import type { CropLogEntry } from "components/CropLog/useCropLogRanking";
import useCropOriginalsPreload from "components/CropLog/useCropOriginalsPreload";
import type { ViewToken } from "react-native";
import { NativeModules } from "react-native";
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";

const photo = ( id: number, size: string ) => (
  `https://static.inaturalist.org/photos/${id}/${size}.jpg`
);
const originals = ( ...ids: number[] ) => ids.map( id => photo( id, "original" ) );
const entry = ( url: string ): CropLogEntry => ( {
  url, x: 0, y: 0, w: 1, h: 1, savedAt: 1,
} );
const entries = [1, 2, 3, 4, 5, 6].map( id => entry( photo( id, "large" ) ) );
const originalManager = NativeModules.FasterImageViewManager;

let cache: Record<string, jest.Mock>;
beforeEach( ( ) => {
  jest.useFakeTimers( );
  cache = {
    copyCached: jest.fn( async ( ) => 1000 ),
    prefetchData: jest.fn( async ( ) => true ),
    stopPrefetchingData: jest.fn( async ( ) => true ),
  };
  NativeModules.FasterImageViewManager = cache;
} );
afterEach( ( ) => { jest.useRealTimers( ); } );
afterAll( ( ) => { NativeModules.FasterImageViewManager = originalManager; } );

const settle = ( ) => act( ( ) => { jest.advanceTimersByTime( 1000 ); } );
const preload = ( list = entries ) => renderHook(
  ( { enabled, shown }: { enabled: boolean; shown: CropLogEntry[] } ) => (
    useCropOriginalsPreload( shown, enabled )
  ),
  { initialProps: { enabled: true, shown: list } },
);
const scrollTo = ( onChanged: ReturnType<typeof useCropOriginalsPreload>, index: number ) => (
  act( ( ) => onChanged( { viewableItems: [{ index } as ViewToken] } ) )
);

describe( "useCropOriginalsPreload", ( ) => {
  it( "caches the first entries' originals once the list settles", ( ) => {
    preload( );
    expect( cache.prefetchData ).not.toHaveBeenCalled( );
    settle( );
    expect( cache.prefetchData.mock.calls ).toEqual( [[originals( 1, 2, 3, 4 )]] );
  } );

  it( "asks for the same URL the crop editor looks up in the cache", async ( ) => {
    preload( );
    settle( );
    jest.useRealTimers( );
    jest.mocked( exists ).mockResolvedValue( false );
    await ensureLocalImageForCrop( entries[0].url, "original" );
    expect( cache.copyCached.mock.calls[0][0] ).toBe( cache.prefetchData.mock.calls[0][0][0] );
  } );

  it( "downloads only what's new when scrolled, and drops what's gone by", ( ) => {
    const { result } = preload( );
    settle( );
    cache.stopPrefetchingData.mockClear( );
    scrollTo( result.current, 2 );
    expect( cache.stopPrefetchingData ).toHaveBeenCalledWith( originals( 1, 2 ) );
    settle( );
    expect( cache.prefetchData ).toHaveBeenLastCalledWith( originals( 5, 6 ) );
  } );

  it( "doesn't download for entries scrolled past", ( ) => {
    const { result } = preload( );
    scrollTo( result.current, 1 );
    act( ( ) => { jest.advanceTimersByTime( 500 ); } );
    scrollTo( result.current, 4 );
    settle( );
    expect( cache.prefetchData.mock.calls ).toEqual( [[originals( 5, 6 )]] );
  } );

  it( "stops when the editor opens, and leaves nothing running once closed", ( ) => {
    const { rerender, unmount } = preload( );
    settle( );
    rerender( { enabled: false, shown: entries } );
    expect( cache.stopPrefetchingData ).toHaveBeenLastCalledWith( originals( 1, 2, 3, 4 ) );
    rerender( { enabled: true, shown: entries } );
    settle( );
    cache.stopPrefetchingData.mockClear( );
    unmount( );
    expect( cache.stopPrefetchingData ).toHaveBeenCalledWith( originals( 1, 2, 3, 4 ) );
  } );

  it( "doesn't ask again when the log reloads unchanged", ( ) => {
    const { rerender } = preload( );
    settle( );
    rerender( { enabled: true, shown: entries.map( e => ( { ...e } ) ) } );
    settle( );
    expect( cache.prefetchData ).toHaveBeenCalledTimes( 1 );
  } );

  it( "skips import crops, and does nothing where the editor can't read the cache", ( ) => {
    preload( [entry( "file:///large.jpg" )] );
    settle( );
    delete cache.copyCached;
    preload( );
    settle( );
    expect( cache.prefetchData ).not.toHaveBeenCalled( );
  } );
} );
