import { readDir } from "@dr.pogodin/react-native-fs";
import { NativeModules } from "react-native";
import {
  formatFileSize,
  getStorageFiles,
  sortStorageFiles,
  storageFileKind,
  storageFileUri,
} from "sharedHelpers/storageFiles";

const mockImageCache = "/caches/com.github.kean.Nuke.DataCache";

jest.mock( "@dr.pogodin/react-native-fs", ( ) => ( {
  DocumentDirectoryPath: "/documents",
  CachesDirectoryPath: "/caches",
  TemporaryDirectoryPath: "/tmp",
  LibraryDirectoryPath: "",
  MainBundlePath: "",
  readDir: jest.fn( ( ) => Promise.resolve( [] ) ),
} ) );

// Loaded by the test setup, so before the directories above are mocked
jest.mock( "appConstants/paths", ( ) => ( {
  ...jest.requireActual( "appConstants/paths" ),
  remoteImageCachePath: "/caches/com.github.kean.Nuke.DataCache",
} ) );

const entry = ( path: string, size: number, isDirectory = false ) => ( {
  name: path.slice( path.lastIndexOf( "/" ) + 1 ),
  path,
  size,
  mtime: new Date( 5000 ),
  isDirectory: ( ) => isDirectory,
} );

const tree: Record<string, ReturnType<typeof entry>[]> = {
  "/documents": [
    entry( "/documents/photoUploads", 64, true ),
    entry( "/documents/db.realm", 300 ),
  ],
  "/documents/photoUploads": [entry( "/documents/photoUploads/a.jpg", 1000 )],
};

const file = ( path: string, bytes: number, lastUsedAt: number | null ) => ( {
  bytes, createdAt: 1, kind: "image" as const, lastUsedAt, modifiedAt: 1, name: path, path,
} );

describe( "getStorageFiles", ( ) => {
  beforeEach( ( ) => {
    ( readDir as jest.Mock ).mockImplementation( ( path: string ) => (
      Promise.resolve( tree[path] ?? [] )
    ) );
  } );

  afterEach( ( ) => {
    delete NativeModules.StorageFiles;
  } );

  it( "lists only the category's files, without a native module", async ( ) => {
    expect( await getStorageFiles( "photos" ) ).toEqual( [{
      bytes: 1000,
      createdAt: null,
      kind: "image",
      lastUsedAt: null,
      modifiedAt: 5000,
      name: "a.jpg",
      path: "/documents/photoUploads/a.jpg",
    }] );
  } );

  it( "reports when each file was last used", async ( ) => {
    NativeModules.StorageFiles = {
      listFiles: jest.fn( ( root: string ) => Promise.resolve( root === "/caches"
        ? {
          paths: ["com.github.kean.Nuke.DataCache/abc123", "response.json"],
          sizes: [10, 20],
          created: [1, 1],
          modified: [50, 50],
          accessed: [90, 90],
        }
        : {
          paths: [], sizes: [], created: [], modified: [], accessed: [],
        } ) ),
    };
    const [image, response] = await getStorageFiles( "cache" );
    // The image cache keeps its own last-used date in the modification date
    expect( image ).toMatchObject( {
      path: `${mockImageCache}/abc123`, kind: "image", lastUsedAt: 50,
    } );
    expect( response ).toMatchObject( { kind: "other", lastUsedAt: 90, modifiedAt: 50 } );
  } );

  it( "lists a category that is a single file", async ( ) => {
    NativeModules.StorageFiles = {
      listFiles: jest.fn( ( ) => Promise.resolve( {
        paths: [""], sizes: [300], created: [1], modified: [2], accessed: [3],
      } ) ),
    };
    expect( await getStorageFiles( "database" ) ).toEqual( [
      expect.objectContaining( { path: "/documents/db.realm", name: "db.realm", bytes: 300 } ),
    ] );
  } );
} );

describe( "storageFileKind", ( ) => {
  it( "tells images and sounds from other files", ( ) => {
    expect( storageFileKind( "/a/b.JPG" ) ).toBe( "image" );
    expect( storageFileKind( "/a/b.m4a" ) ).toBe( "sound" );
    expect( storageFileKind( "/a.jpg/b" ) ).toBe( "other" );
    expect( storageFileKind( `${mockImageCache}/.data-cache-info` ) ).toBe( "other" );
    expect( storageFileKind( `${mockImageCache}/0a1b` ) ).toBe( "image" );
    expect( storageFileKind( `${mockImageCache}/0a1b.alias` ) ).toBe( "other" );
  } );
} );

describe( "sortStorageFiles", ( ) => {
  const files = [file( "a", 1, 30 ), file( "b", 3, 10 ), file( "c", 2, null )];
  it.each( [
    ["largest", "bca"],
    ["recent", "abc"],
    ["oldest", "cba"],
  ] as const )( "sorts by %s", ( sort, expected ) => {
    expect( sortStorageFiles( files, sort ).map( ( { path } ) => path ).join( "" ) )
      .toBe( expected );
  } );
} );

describe( "formatFileSize", ( ) => {
  it.each( [
    [12, "12 B"],
    [1048575, "1.0 MB"],
    [2048, "2 KB"],
    [5.25 * 1048576, "5.3 MB"],
    [1073741823, "1.00 GB"],
  ] )( "formats %d", ( bytes, expected ) => {
    expect( formatFileSize( bytes ) ).toBe( expected );
  } );
} );

describe( "storageFileUri", ( ) => {
  it( "escapes reserved characters", ( ) => {
    expect( storageFileUri( file( "/a/b c#1?.jpg", 1, 1 ) ) ).toBe( "file:///a/b%20c%231%3F.jpg" );
  } );
} );
