import { CachesDirectoryPath, exists, unlink } from "@dr.pogodin/react-native-fs";
import { act, renderHook } from "@testing-library/react-native";
import { NativeModules } from "react-native";

const cachedThumbnailPath = `${CachesDirectoryPath}/inatDeviceThumbnails`;

const MAX_CONCURRENCY = 4;

// Resolvers for every native thumbnail generation still in flight, keyed by
// the uri it was asked to generate.
const pending = new Map( );
const createThumbnail = jest.fn( inputPath => new Promise( resolve => {
  pending.set( inputPath, resolve );
} ) );

// The module captures NativeModules.ImageCropper at import time, so the mock
// has to be in place before it is required (an import would be hoisted above
// this assignment).
NativeModules.ImageCropper = { createThumbnail };
// eslint-disable-next-line global-require
const thumbnails = require( "sharedHelpers/useDeviceImageThumbnail" );

const useDeviceImageThumbnail = thumbnails.default;
const {
  invalidateDeviceImageThumbnail,
  isGeneratedThumbnailUri,
  prefetchDeviceImageThumbnails,
  refreshEditedAssetThumbnails,
} = thumbnails;

// Generation goes through several awaits (mkdir, exists, the native call), so
// let every pending microtask settle.
const flush = async ( ) => {
  await act( async ( ) => {
    await new Promise( resolve => { setImmediate( resolve ); } );
  } );
};

const finish = async ( uri, thumbnailUri = `file:///thumbs/${uri}.jpg` ) => {
  const resolve = pending.get( uri );
  pending.delete( uri );
  resolve( thumbnailUri );
  await flush( );
};

const startedUris = ( ) => createThumbnail.mock.calls.map( call => call[0] );

beforeEach( ( ) => {
  createThumbnail.mockClear( );
  exists.mockResolvedValue( false );
} );

// Leave no job holding a concurrency slot, since the queue is module state
// shared by every test in this file.
afterEach( async ( ) => {
  /* eslint-disable no-await-in-loop */
  while ( pending.size > 0 ) {
    const uris = [...pending.keys( )];
    for ( let i = 0; i < uris.length; i += 1 ) {
      await finish( uris[i] );
    }
  }
  /* eslint-enable no-await-in-loop */
} );

describe( "useDeviceImageThumbnail", ( ) => {
  it( "runs no more than the concurrency cap at once", async ( ) => {
    const uris = ["a1", "a2", "a3", "a4", "a5", "a6"].map( name => `ph://${name}` );

    prefetchDeviceImageThumbnails( uris, 300 );
    await flush( );

    expect( createThumbnail ).toHaveBeenCalledTimes( MAX_CONCURRENCY );
  } );

  it( "serves the backlog newest-first", async ( ) => {
    const uris = ["b1", "b2", "b3", "b4", "b5", "b6"].map( name => `ph://${name}` );

    prefetchDeviceImageThumbnails( uris, 300 );
    await flush( );
    // b5 and b6 are queued behind the four that started.
    await finish( "ph://b1" );

    // The most recently requested photo runs next, so a fresh request never
    // waits behind everything already scrolled past.
    expect( startedUris( ) ).toContain( "ph://b6" );
    expect( startedUris( ) ).not.toContain( "ph://b5" );
  } );

  it( "prioritizes a visible cell over queued prefetches", async ( ) => {
    const uris = ["c1", "c2", "c3", "c4", "c5", "c6"].map( name => `ph://${name}` );

    prefetchDeviceImageThumbnails( uris, 300 );
    await flush( );
    renderHook( ( ) => useDeviceImageThumbnail( "ph://visible", 300 ) );
    await flush( );

    // Every slot is busy, so nothing new starts yet.
    expect( createThumbnail ).toHaveBeenCalledTimes( MAX_CONCURRENCY );

    // As soon as a slot frees up the on-screen photo jumps the prefetch queue.
    await finish( "ph://c1" );
    expect( startedUris( ) ).toContain( "ph://visible" );
    expect( startedUris( ) ).not.toContain( "ph://c6" );
  } );

  it( "abandons a thumbnail whose cell was recycled away before it started", async ( ) => {
    const uris = ["d1", "d2", "d3", "d4", "d5"].map( name => `ph://${name}` );
    const hooks = uris.map( uri => renderHook( ( ) => useDeviceImageThumbnail( uri, 300 ) ) );
    await flush( );

    expect( createThumbnail ).toHaveBeenCalledTimes( MAX_CONCURRENCY );

    // ph://d5 is still queued; unmounting its cell drops it entirely rather
    // than making the next visible photo wait behind it.
    hooks[4].unmount( );
    await finish( "ph://d1" );

    expect( startedUris( ) ).not.toContain( "ph://d5" );
  } );

  it( "returns an already generated thumbnail on the first render", async ( ) => {
    const { result } = renderHook( ( ) => useDeviceImageThumbnail( "ph://e1", 300 ) );
    await flush( );
    expect( result.current ).toBeUndefined( );

    await finish( "ph://e1" );
    expect( result.current ).toEqual( "file:///thumbs/ph://e1.jpg" );

    // Scrolling back to a photo already seen must not blank the cell while a
    // fresh request round-trips.
    const { result: remounted } = renderHook(
      ( ) => useDeviceImageThumbnail( "ph://e1", 300 ),
    );
    expect( remounted.current ).toEqual( "file:///thumbs/ph://e1.jpg" );
    expect( createThumbnail ).toHaveBeenCalledTimes( 1 );
  } );

  it( "runs only one full-resolution decode at a time", async ( ) => {
    const uris = ["h1", "h2", "h3"].map( name => `ph://${name}` );

    // Full-resolution decodes hold a whole frame in memory at once, so they
    // get a slot of their own rather than the four every other size shares.
    prefetchDeviceImageThumbnails( uris, 16384 );
    await flush( );
    expect( createThumbnail ).toHaveBeenCalledTimes( 1 );

    // The rest are still queued, not dropped, and follow one by one.
    await finish( "ph://h1" );
    expect( createThumbnail ).toHaveBeenCalledTimes( 2 );
    expect( startedUris( ) ).toContain( "ph://h3" );
    expect( startedUris( ) ).not.toContain( "ph://h2" );

    // Smaller work still fills the remaining slots while one of these runs.
    prefetchDeviceImageThumbnails( ["ph://small"], 300 );
    await flush( );
    expect( startedUris( ) ).toContain( "ph://small" );
  } );

  it( "regenerates a thumbnail the caller couldn't decode", async ( ) => {
    const generated = `file://${cachedThumbnailPath}/f1.jpg`;
    renderHook( ( ) => useDeviceImageThumbnail( "ph://f1", 300 ) );
    await flush( );
    await finish( "ph://f1", generated );
    expect( createThumbnail ).toHaveBeenCalledTimes( 1 );

    await act( async ( ) => {
      await invalidateDeviceImageThumbnail( generated, "ph://f1" );
    } );

    // Without the invalidation the cache would hand the same unopenable file
    // to every cell that asks for this photo from now on.
    renderHook( ( ) => useDeviceImageThumbnail( "ph://f1", 300 ) );
    await flush( );
    expect( startedUris( ).filter( uri => uri === "ph://f1" ) ).toHaveLength( 2 );
  } );

  it(
    "regenerates for the cell that was drawing the file when it was thrown away",
    async ( ) => {
      const generated = `file://${cachedThumbnailPath}/f2.jpg`;
      const { result } = renderHook( ( ) => useDeviceImageThumbnail( "ph://f2", 300 ) );
      await flush( );
      await finish( "ph://f2", generated );
      expect( result.current ).toEqual( generated );

      await act( async ( ) => {
        await invalidateDeviceImageThumbnail( generated, "ph://f2" );
      } );

      // The cell drawing the deleted file is the one that needs it back, and it
      // holds the path in its own state: without a signal it keeps handing out a
      // file that is no longer on disk and nothing ever regenerates it, so
      // invalidation left the photo with no thumbnail rather than a fresh one.
      expect( result.current ).toBeUndefined( );
      await flush( );
      expect( startedUris( ).filter( uri => uri === "ph://f2" ) ).toHaveLength( 2 );

      await finish( "ph://f2", generated );
      expect( result.current ).toEqual( generated );
    },
  );

  it(
    "leaves a healthy cell alone when someone else's thumbnail is thrown away",
    async ( ) => {
      const generated = `file://${cachedThumbnailPath}/f3.jpg`;
      const { result } = renderHook( ( ) => useDeviceImageThumbnail( "ph://f3", 300 ) );
      await flush( );
      await finish( "ph://f3", generated );

      await act( async ( ) => {
        await invalidateDeviceImageThumbnail(
          `file://${cachedThumbnailPath}/somethingElse.jpg`,
          "ph://other",
        );
      } );
      await flush( );

      expect( result.current ).toEqual( generated );
      expect( startedUris( ).filter( uri => uri === "ph://f3" ) ).toHaveLength( 1 );
    },
  );

  it( "throws a thumbnail away once, however many cells were drawing it", async ( ) => {
    const generated = `file://${cachedThumbnailPath}/f4.jpg`;
    renderHook( ( ) => useDeviceImageThumbnail( "ph://f4", 300 ) );
    await flush( );
    await finish( "ph://f4", generated );
    // The file is on disk to be deleted (util.unlink checks before it tries).
    exists.mockResolvedValue( true );
    unlink.mockClear( );

    await act( async ( ) => {
      await invalidateDeviceImageThumbnail( generated, "ph://f4" );
      // Every other cell drawing the same photo reports the same bad file, and
      // regeneration writes it back to the same path: deleting it again would
      // just start the cycle over.
      await invalidateDeviceImageThumbnail( generated, "ph://f4" );
    } );

    expect( unlink ).toHaveBeenCalledTimes( 1 );
  } );

  it( "tells a generated thumbnail from the photo it stands for", ( ) => {
    expect( isGeneratedThumbnailUri( `file://${cachedThumbnailPath}/f5.jpg` ) ).toBe( true );
    expect( isGeneratedThumbnailUri( "ph://f5" ) ).toBe( false );
    expect( isGeneratedThumbnailUri( "file:///photoUploads/f5.jpg" ) ).toBe( false );
    expect( isGeneratedThumbnailUri( undefined ) ).toBe( false );
  } );

  it( "serves an animated image as itself so it keeps playing", async ( ) => {
    const gif = "file:///videoLibrary/g2.gif";
    const { result } = renderHook( ( ) => useDeviceImageThumbnail( gif, 300 ) );
    await flush( );

    // A generated thumbnail is one still frame, so a GIF drawn through one is
    // a video import frozen on its first frame.
    expect( result.current ).toEqual( gif );
    expect( startedUris( ) ).not.toContain( gif );
  } );

  it( "generates no thumbnail when an animated image is prefetched", async ( ) => {
    prefetchDeviceImageThumbnails( ["file:///videoLibrary/g3.gif"], 300 );
    await flush( );

    expect( createThumbnail ).not.toHaveBeenCalled( );
  } );

  it( "regenerates the thumbnail of a Photos asset the app edited", async ( ) => {
    const uri = "ph://H1/L0/001";
    const { result } = renderHook( ( ) => useDeviceImageThumbnail( uri, 300 ) );
    await flush( );
    const [, , before] = createThumbnail.mock.calls[0];
    await finish( uri, "file:///thumbs/before.jpg" );
    expect( result.current ).toEqual( "file:///thumbs/before.jpg" );

    act( ( ) => refreshEditedAssetThumbnails( "ph://H1" ) );
    await flush( );
    // To another file: the one from before the edit is still on disk
    expect( createThumbnail.mock.calls[1][2] ).not.toEqual( before );
    await finish( uri, "file:///thumbs/after.jpg" );
    expect( result.current ).toEqual( "file:///thumbs/after.jpg" );
  } );

  it( "never deletes anything outside the thumbnail cache", async ( ) => {
    exists.mockResolvedValue( true );
    unlink.mockClear( );

    await invalidateDeviceImageThumbnail( "file:///galleryPhotos/g1.CR3", "file:///g1.CR3" );

    expect( unlink ).not.toHaveBeenCalled( );
  } );
} );
