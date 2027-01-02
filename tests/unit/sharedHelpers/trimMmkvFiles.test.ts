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
  let now = 0;
  const laterTrim = ( hours: number ) => {
    now += hours * 60 * 60 * 1000;
    return trim( );
  };

  beforeEach( ( ) => {
    mockTrimmedSizes.clear( );
    now = Date.UTC( 2027, 0, 2 );
    jest.spyOn( Date, "now" ).mockImplementation( ( ) => now );
    mockTrim.mockReset( );
    mockTrim.mockImplementation( ( id: string ) => { mockFiles[id] = 2 * MB; } );
    trim = jest.requireActual( "sharedHelpers/trimMmkvFiles" ).default;
  } );

  afterEach( ( ) => jest.restoreAllMocks( ) );

  it( "trims at most every six hours", async ( ) => {
    mockFiles = { "http-cache": 64 * MB };
    await trim( );
    mockFiles["http-cache"] = 64 * MB;
    await laterTrim( 5 );
    expect( mockTrim ).toHaveBeenCalledTimes( 1 );
    await laterTrim( 2 );
    expect( mockTrim ).toHaveBeenCalledTimes( 2 );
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
    await laterTrim( 7 );
    expect( mockTrim ).toHaveBeenCalledTimes( 1 );

    mockFiles["http-cache"] = 8 * MB;
    await laterTrim( 7 );
    expect( mockTrim ).toHaveBeenCalledTimes( 2 );
  } );
} );
