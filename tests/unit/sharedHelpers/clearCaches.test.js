import { readDir } from "@dr.pogodin/react-native-fs";
import {
  photoLibraryPhotosPath, photoUploadPath, remoteImageCachePath,
} from "appConstants/paths";
import {
  clearGalleryPhotos, clearSyncedMediaForUpload, evictCaches, trimRemoteImageCache,
} from "sharedHelpers/clearCaches";
import { unlink } from "sharedHelpers/util";
import useStore from "stores/useStore";

jest.mock( "@dr.pogodin/react-native-fs", ( ) => ( {
  DocumentDirectoryPath: "/documents",
  exists: jest.fn( ( ) => Promise.resolve( true ) ),
  readDir: jest.fn( ( ) => Promise.resolve( [] ) ),
  stat: jest.fn( ( ) => Promise.resolve( { size: 1, mtime: 0 } ) ),
} ) );

jest.mock( "sharedHelpers/util", ( ) => ( {
  unlink: jest.fn( ( ) => Promise.resolve( ) ),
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
} );
