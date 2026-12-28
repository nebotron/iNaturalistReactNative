import type trimMmkvFiles from "sharedHelpers/trimMmkvFiles";

const MB = 1024 * 1024;
let mockFiles: Record<string, number> = {};
const mockTrim = jest.fn( );
const mockTrimmedSizes = new Map<string, number>( );

jest.mock( "@dr.pogodin/react-native-fs", ( ) => ( {
  DocumentDirectoryPath: "/docs",
  readDir: async ( ) => Object.entries( mockFiles ).map( ( [name, size] ) => ( {
    name, size, isFile: ( ) => true,
  } ) ),
} ) );

jest.mock( "react-native-mmkv", ( ) => ( {
  MMKV: function MockMMKV( { id }: { id: string } ) {
    return {
      trim: ( ) => mockTrim( id ),
      getNumber: ( key: string ) => mockTrimmedSizes.get( key ),
      set: ( key: string, value: number ) => mockTrimmedSizes.set( key, value ),
    };
  },
} ) );

jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: { extend: ( ) => ( { info: jest.fn( ) } ) },
} ) );

describe( "trimMmkvFiles", ( ) => {
  let trim: typeof trimMmkvFiles;

  beforeEach( ( ) => {
    mockTrimmedSizes.clear( );
    mockTrim.mockReset( );
    mockTrim.mockImplementation( ( id: string ) => { mockFiles[id] = 2 * MB; } );
    trim = jest.requireActual( "sharedHelpers/trimMmkvFiles" ).default;
  } );

  it( "trims the large files, and only those", async ( ) => {
    mockFiles = {
      "http-cache": 64 * MB, "http-cache.crc": 4 * MB, "photo-import": 16 * 1024,
    };
    await trim( );
    expect( mockTrim.mock.calls ).toEqual( [["http-cache"]] );
  } );

  it( "trims a file again only once its size has changed", async ( ) => {
    mockFiles = { "http-cache": 64 * MB };
    await trim( );
    await trim( );
    expect( mockTrim ).toHaveBeenCalledTimes( 1 );

    mockFiles["http-cache"] = 8 * MB;
    await trim( );
    expect( mockTrim ).toHaveBeenCalledTimes( 2 );
  } );
} );
