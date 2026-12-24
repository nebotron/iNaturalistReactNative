import { readFootprintMB } from "sharedHelpers/memoryWatermark";
import measureDetectionStages from "sharedHelpers/subjectDetectionMemory";

jest.mock( "sharedHelpers/memoryWatermark", ( ) => ( {
  readFootprintMB: jest.fn( ),
} ) );

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

const mockedRead = readFootprintMB as jest.Mock;

describe( "measureDetectionStages", ( ) => {
  beforeEach( ( ) => {
    mockInfoWithExtra.mockClear( );
  } );

  it( "logs each stage's growth once a batch of 20 jobs is done", async ( ) => {
    // Per job: start, after download, after size, after detect
    let footprint = 1000;
    mockedRead.mockImplementation( async ( ) => footprint );
    const runJob = ( ) => measureDetectionStages( async stageDone => {
      footprint += 1;
      await stageDone( "download" );
      footprint += 2;
      await stageDone( "size" );
      footprint += 30;
      await stageDone( "detect" );
      return "done";
    } );

    for ( let i = 0; i < 19; i += 1 ) {
      // eslint-disable-next-line no-await-in-loop
      await expect( runJob( ) ).resolves.toBe( "done" );
    }
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );

    await runJob( );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 1 );
    const [message, extra] = mockInfoWithExtra.mock.calls[0];
    expect( message ).toBe( "subject_detection_memory" );
    expect( extra ).toMatchObject( {
      count: 20,
      meanNetMB: 33,
      sumNetMB: 660,
      alone: 20,
      startMB: 1000,
      endMB: 1660,
    } );
    expect( JSON.parse( extra.stages ) ).toEqual( {
      download: { meanMB: 1, maxMB: 1 },
      size: { meanMB: 2, maxMB: 2 },
      detect: { meanMB: 30, maxMB: 30 },
    } );
  } );

  it( "records nothing where the footprint can't be read", async ( ) => {
    mockedRead.mockResolvedValue( null );
    for ( let i = 0; i < 20; i += 1 ) {
      // eslint-disable-next-line no-await-in-loop
      await measureDetectionStages( async stageDone => {
        await stageDone( "download" );
        return null;
      } );
    }
    expect( mockInfoWithExtra ).not.toHaveBeenCalled( );
  } );
} );
