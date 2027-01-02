import { readDir } from "@dr.pogodin/react-native-fs";
import {
  photoLibraryPhotosPath, photoUploadPath, remoteImageCachePath,
} from "appConstants/paths";
import {
  clearGalleryPhotos, clearSyncedMediaForUpload, evictCaches, trimRemoteImageCache,
  watchGalleryPhotos,
} from "sharedHelpers/clearCaches";
import { holdImportedOriginals, importedOriginalsInUse } from "sharedHelpers/importedOriginals";
import { unlink } from "sharedHelpers/util";
import { clearVideoStabilizerFiles } from "sharedHelpers/videoStabilizerNative";
import useStore from "stores/useStore";
import useVideoStabilizer from "stores/videoStabilizer";

jest.mock( "@dr.pogodin/react-native-fs", ( ) => ( {
  DocumentDirectoryPath: "/documents",
  exists: jest.fn( ( ) => Promise.resolve( true ) ),
  readDir: jest.fn( ( ) => Promise.resolve( [] ) ),
  stat: jest.fn( ( ) => Promise.resolve( { size: 1, mtime: 0 } ) ),
} ) );

jest.mock( "sharedHelpers/util", ( ) => ( {
  unlink: jest.fn( ( ) => Promise.resolve( ) ),
} ) );

jest.mock( "sharedHelpers/videoStabilizerNative", ( ) => ( {
  clearVideoStabilizerFiles: jest.fn( ( ) => Promise.resolve( ) ),
} ) );

const dirFile = name => ( {
  name,
  path: `${photoLibraryPhotosPath}/${name}`,
} );

describe( "clearGalleryPhotos", ( ) => {
  beforeEach( ( ) => {
    jest.clearAllMocks( );
    useStore.setState( { groupedPhotos: [] } );
  } );

  it( "deletes all gallery files when there is no Group Photos progress", async ( ) => {
    readDir.mockResolvedValueOnce( [dirFile( "a.jpg" ), dirFile( "b.jpg" )] );

    await clearGalleryPhotos( );

    expect( unlink ).toHaveBeenCalledTimes( 2 );
    expect( unlink ).toHaveBeenCalledWith( `${photoLibraryPhotosPath}/a.jpg` );
    expect( unlink ).toHaveBeenCalledWith( `${photoLibraryPhotosPath}/b.jpg` );
  } );

  it( "preserves files still referenced by in-progress groupedPhotos", async ( ) => {
    useStore.setState( {
      groupedPhotos: [
        { photos: [{ image: { uri: `file://${photoLibraryPhotosPath}/keep.jpg` } }] },
      ],
    } );
    readDir.mockResolvedValueOnce( [dirFile( "keep.jpg" ), dirFile( "stale.jpg" )] );

    await clearGalleryPhotos( );

    expect( unlink ).toHaveBeenCalledTimes( 1 );
    expect( unlink ).toHaveBeenCalledWith( `${photoLibraryPhotosPath}/stale.jpg` );
    expect( unlink ).not.toHaveBeenCalledWith( `${photoLibraryPhotosPath}/keep.jpg` );
  } );
} );

describe( "imported originals in use", ( ) => {
  const saveCropped = ( name, observationSyncedAt ) => global.realm.write( ( ) => {
    global.realm.create( "Observation", {
      uuid: name,
      _synced_at: observationSyncedAt,
      _updated_at: new Date( 2000 ),
      observationPhotos: [{
        uuid: `${name}-photo`,
        _synced_at: observationSyncedAt,
        originalDevicePhotoUri: `file:///old/Documents/usbStaging/${name}.jpg`,
        photo: { id: 1, cropOriginalLocalFilePath: `galleryPhotos/${name}.jpg` },
      }],
    } );
  } );

  beforeEach( ( ) => {
    jest.clearAllMocks( );
    useStore.setState( { groupedPhotos: [], observations: [], groupPhotosUndoStack: [] } );
  } );

  afterEach( ( ) => {
    global.realm.write( ( ) => global.realm.deleteAll( ) );
    jest.useRealTimers( );
  } );

  it( "keeps the original of a crop until its observation is uploaded", async ( ) => {
    saveCropped( "waiting", null );
    saveCropped( "uploaded", new Date( 3000 ) );
    readDir.mockResolvedValueOnce( [dirFile( "waiting.jpg" ), dirFile( "uploaded.jpg" )] );

    await clearGalleryPhotos( global.realm );

    expect( unlink.mock.calls ).toEqual( [[`${photoLibraryPhotosPath}/uploaded.jpg`]] );
    expect( importedOriginalsInUse( global.realm ) )
      .toEqual( new Set( ["usbStaging/waiting.jpg", "galleryPhotos/waiting.jpg"] ) );
  } );

  it( "keeps every original of a saved observation being edited", ( ) => {
    let saved;
    global.realm.write( ( ) => {
      saved = global.realm.create( "Observation", {
        uuid: "edited",
        _synced_at: new Date( 3000 ),
        _updated_at: new Date( 2000 ),
        observationPhotos: [1, 2].map( id => ( {
          uuid: `edited-${id}`,
          originalDevicePhotoUri: `file:///old/Documents/usbStaging/edited-${id}.jpg`,
          photo: { id, cropOriginalLocalFilePath: `galleryPhotos/edited-${id}.jpg` },
        } ) ),
      } );
    } );
    const kept = new Set( [
      "usbStaging/edited-1.jpg", "galleryPhotos/edited-1.jpg",
      "usbStaging/edited-2.jpg", "galleryPhotos/edited-2.jpg",
    ] );
    // Its photos link back to it, both live and as the store holds it. The same
    // object standing in two places mustn't hide another's photos.
    [saved, saved.toJSON( )].forEach( observation => {
      useStore.setState( { observations: [observation], currentObservation: observation } );
      expect( importedOriginalsInUse( global.realm ) ).toEqual( kept );
    } );
    const unsaved = { observationPhotos: [{ originalDevicePhotoUri: "file:///x/usbStaging/new.jpg" }] };
    useStore.setState( { observations: [saved.toJSON( ), unsaved], currentObservation: null } );
    expect( importedOriginalsInUse( global.realm ) )
      .toEqual( new Set( [...kept, "usbStaging/new.jpg"] ) );
    useStore.setState( { observations: [], currentObservation: null } );
  } );

  it( "keeps photos undo can bring back", async ( ) => {
    useStore.setState( {
      groupPhotosUndoStack: [
        { groups: [{ photos: [{ image: { uri: `file://${photoLibraryPhotosPath}/undo.jpg` } }] }] },
      ],
    } );
    readDir.mockResolvedValueOnce( [dirFile( "undo.jpg" )] );
    await clearGalleryPhotos( global.realm );
    expect( unlink ).not.toHaveBeenCalled( );
  } );

  it( "clears a minute after an import ends, once its photos are saved", async ( ) => {
    jest.useFakeTimers( );
    readDir.mockResolvedValue( [dirFile( "done.jpg" )] );
    const watcher = watchGalleryPhotos( global.realm );
    useStore.setState( {
      groupedPhotos: [{ photos: [{ image: { uri: `file://${photoLibraryPhotosPath}/done.jpg` } }] }],
    } );
    const release = holdImportedOriginals( );
    useStore.setState( { groupedPhotos: [] } );

    // Going to the background doesn't cut the wait short
    await watcher.clearNow( );
    await jest.advanceTimersByTimeAsync( 61 * 1000 );
    expect( unlink ).not.toHaveBeenCalled( );

    release( );
    await jest.advanceTimersByTimeAsync( 60 * 1000 );
    expect( unlink ).toHaveBeenCalledWith( `${photoLibraryPhotosPath}/done.jpg` );
    watcher.stop( );
    readDir.mockResolvedValue( [] );
  } );
} );

describe( "clearSyncedMediaForUpload", ( ) => {
  const realm = {
    objects: ( ) => ( { filtered: ( ) => [] } ),
  };

  const uploadFile = name => ( { name, path: `${photoUploadPath}/${name}` } );

  beforeEach( ( ) => {
    jest.clearAllMocks( );
    useStore.setState( { groupedPhotos: [] } );
  } );

  // Group Photos crops are written to photoUploads but don't reach Realm until
  // the import finishes, so nothing in the Realm query protects them
  it( "preserves crops of an in-progress Group Photos import", async ( ) => {
    useStore.setState( {
      groupedPhotos: [
        {
          photos: [{
            image: {
              uri: `file://${photoUploadPath}/crop.jpg`,
              cropOriginalUri: `file://${photoUploadPath}/original-crop-original.jpg`,
            },
          }],
        },
      ],
    } );
    readDir.mockResolvedValueOnce( [
      uploadFile( "crop.jpg" ),
      uploadFile( "original-crop-original.jpg" ),
      uploadFile( "stale.jpg" ),
    ] );

    await clearSyncedMediaForUpload( realm );

    expect( unlink ).toHaveBeenCalledTimes( 1 );
    expect( unlink ).toHaveBeenCalledWith( `${photoUploadPath}/stale.jpg` );
  } );

  // Editing a photo leaves its observation photo's _synced_at alone
  it( "preserves an uploaded photo's edit until it's uploaded too", async ( ) => {
    const savePhoto = ( name, observationSyncedAt ) => global.realm.create( "Observation", {
      uuid: name,
      _synced_at: observationSyncedAt,
      _updated_at: new Date( 2000 ),
      observationPhotos: [{
        uuid: `${name}-photo`,
        _synced_at: new Date( 1000 ),
        photo: {
          id: 1,
          localFilePath: `photoUploads/${name}.jpg`,
          cropOriginalLocalFilePath: `photoUploads/${name}-original.jpg`,
        },
      }],
    } );
    global.realm.write( ( ) => {
      savePhoto( "edited", new Date( 1000 ) );
      savePhoto( "uploaded", new Date( 3000 ) );
    } );
    readDir.mockResolvedValueOnce( [
      uploadFile( "edited.jpg" ),
      uploadFile( "edited-original.jpg" ),
      uploadFile( "uploaded.jpg" ),
      uploadFile( "uploaded-original.jpg" ),
    ] );

    await clearSyncedMediaForUpload( global.realm );
    global.realm.write( ( ) => global.realm.deleteAll( ) );

    expect( unlink.mock.calls.flat( ) ).toEqual( [
      `${photoUploadPath}/uploaded.jpg`,
      `${photoUploadPath}/uploaded-original.jpg`,
    ] );
  } );
} );

describe( "trimRemoteImageCache", ( ) => {
  const MB = 1024 * 1024;
  const cached = ( name, mb, daysAgo ) => ( {
    name,
    path: `${remoteImageCachePath}/${name}`,
    size: mb * MB,
    mtime: new Date( Date.now( ) - daysAgo * 24 * 60 * 60 * 1000 ),
    isFile: ( ) => true,
  } );

  beforeEach( ( ) => jest.clearAllMocks( ) );

  it( "removes the least recently used images and sounds to fit one limit", async ( ) => {
    readDir.mockResolvedValueOnce( [
      cached( "recent.caf", 100, 1 ),
      cached( "oldest.caf", 100, 9 ),
      cached( "recentimage", 200, 2 ),
      cached( "oldimage", 150, 8 ),
    ] );
    await trimRemoteImageCache( );
    expect( unlink.mock.calls.map( ( [path] ) => path ) ).toEqual( [
      `${remoteImageCachePath}/oldest.caf`, `${remoteImageCachePath}/oldimage`,
    ] );
  } );

  it( "removes nothing while images and sounds fit together", async ( ) => {
    readDir.mockResolvedValueOnce( [
      cached( "old.caf", 200, 30 ), cached( "image", 250, 1 ),
    ] );
    await trimRemoteImageCache( );
    expect( unlink ).not.toHaveBeenCalled( );
  } );
} );

describe( "evictCaches", ( ) => {
  const imageCacheListings = ( ) => readDir.mock.calls
    .filter( ( [dir] ) => dir === remoteImageCachePath ).length;

  afterEach( ( ) => jest.restoreAllMocks( ) );

  it( "trims the image cache at most once an hour", async ( ) => {
    jest.clearAllMocks( );
    const start = Date.now( );
    const now = jest.spyOn( Date, "now" ).mockReturnValue( start );
    await evictCaches( );
    expect( imageCacheListings( ) ).toBe( 1 );

    now.mockReturnValue( start + 59 * 60 * 1000 );
    await evictCaches( );
    expect( imageCacheListings( ) ).toBe( 1 );

    now.mockReturnValue( start + 61 * 60 * 1000 );
    await evictCaches( );
    expect( imageCacheListings( ) ).toBe( 2 );
  } );

  it( "deletes the video stabilizer's files unless it has a video open", async ( ) => {
    clearVideoStabilizerFiles.mockClear( );
    const { reset, set } = useVideoStabilizer.getState( );
    set( { videoPath: "/caches/VideoStabilizer/input.mov" } );
    await evictCaches( );
    reset( );
    set( { busy: { phase: "importing", progress: 0 } } );
    await evictCaches( );
    expect( clearVideoStabilizerFiles ).not.toHaveBeenCalled( );

    reset( );
    await evictCaches( );
    expect( clearVideoStabilizerFiles ).toHaveBeenCalledTimes( 1 );
  } );
} );
