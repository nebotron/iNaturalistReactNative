import NetInfo from "@react-native-community/netinfo";
import {
  beginUploadStats,
  describeConnection,
  describeUploadStats,
  noteMediaUploaded,
  takeUploadStats,
} from "uploaders/utils/uploadStats";

describe( "uploadStats", ( ) => {
  it( "adds up the media sent for an observation", ( ) => {
    const end = beginUploadStats( "a" );
    noteMediaUploaded( "a", 2048, 300 );
    noteMediaUploaded( "a", 1024, 900 );
    noteMediaUploaded( "someone-else", 4096, 5000 );
    end( );
    expect( describeUploadStats( takeUploadStats( "a" ), "wifi" ) ).toEqual(
      ", media bytes: 3KB in 2, slowest item: 900ms, in flight: 1, network: wifi",
    );
  } );

  it( "counts the most observations sending media at once while each did", ( ) => {
    const endFirst = beginUploadStats( "a" );
    const endSecond = beginUploadStats( "b" );
    endSecond( );
    const endThird = beginUploadStats( "c" );
    endFirst( );
    endThird( );
    expect( takeUploadStats( "a" )?.peakInFlight ).toEqual( 2 );
    expect( takeUploadStats( "b" )?.peakInFlight ).toEqual( 2 );
    expect( takeUploadStats( "c" )?.peakInFlight ).toEqual( 2 );
  } );

  it( "forgets an observation's stats once taken", ( ) => {
    beginUploadStats( "a" )( );
    expect( takeUploadStats( "a" ) ).toBeDefined( );
    expect( takeUploadStats( "a" ) ).toBeUndefined( );
    expect( describeUploadStats( undefined, "none" ) ).toEqual(
      ", media bytes: 0KB in 0, slowest item: 0ms, in flight: 0, network: none",
    );
  } );

  it( "names the cellular generation", async ( ) => {
    jest.mocked( NetInfo.fetch ).mockResolvedValueOnce( {
      type: "cellular",
      details: { cellularGeneration: "4g" },
    } as Awaited<ReturnType<typeof NetInfo.fetch>> );
    expect( await describeConnection( ) ).toEqual( "cellular 4g" );
  } );
} );
