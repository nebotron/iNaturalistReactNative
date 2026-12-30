import { maintainAnimalCropLog } from "sharedHelpers/animalCropLog";
import { maintainBrightnessLog } from "sharedHelpers/brightnessLog";
import maintainFirebaseLogs from "sharedHelpers/maintainFirebaseLogs";

jest.mock( "sharedHelpers/animalCropLog", ( ) => ( {
  maintainAnimalCropLog: jest.fn( async ( ) => undefined ),
} ) );
jest.mock( "sharedHelpers/brightnessLog", ( ) => ( {
  maintainBrightnessLog: jest.fn( async ( ) => undefined ),
} ) );

const HOUR = 60 * 60 * 1000;
// The last run is remembered between tests, so each starts long after the one
// before it
let start = 1_900_000_000_000;

describe( "maintainFirebaseLogs", ( ) => {
  let now: jest.SpyInstance;

  beforeEach( async ( ) => {
    start += 1000 * HOUR;
    jest.clearAllMocks( );
    now = jest.spyOn( Date, "now" ).mockReturnValue( start );
    await maintainFirebaseLogs( );
  } );

  afterEach( ( ) => now.mockRestore( ) );

  it( "maintains both logs the first time", ( ) => {
    expect( maintainAnimalCropLog ).toHaveBeenCalledTimes( 1 );
    expect( maintainBrightnessLog ).toHaveBeenCalledTimes( 1 );
  } );

  it( "waits a day before doing it again", async ( ) => {
    now.mockReturnValue( start + 23 * HOUR );
    await maintainFirebaseLogs( );
    expect( maintainAnimalCropLog ).toHaveBeenCalledTimes( 1 );

    now.mockReturnValue( start + 24 * HOUR );
    await maintainFirebaseLogs( );
    expect( maintainAnimalCropLog ).toHaveBeenCalledTimes( 2 );
    expect( maintainBrightnessLog ).toHaveBeenCalledTimes( 2 );
  } );

  it( "isn't put off by a clock that was set back", async ( ) => {
    now.mockReturnValue( start - 100 * HOUR );
    await maintainFirebaseLogs( );
    expect( maintainAnimalCropLog ).toHaveBeenCalledTimes( 2 );
  } );
} );
