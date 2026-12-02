import NetInfo from "@react-native-community/netinfo";
import {
  beginUploadStats,
  describeConnection,
  describeUploadStats,
  noteMediaUploaded,
} from "uploaders/utils/uploadStats";

describe( "uploadStats", ( ) => {
  it( "adds up the media sent for an observation", ( ) => {
    const upload = beginUploadStats( "a" );
    noteMediaUploaded( "a", 2048, 300 );
    noteMediaUploaded( "a", 1024, 900 );
    noteMediaUploaded( "someone-else", 4096, 5000 );
    expect( describeUploadStats( upload, "wifi" ) ).toEqual(
      ", media bytes: 3KB in 2, slowest item: 900ms, in flight: 1, network: wifi",
    );
    upload.end( );
  } );

  it( "counts the most uploads running at once while each ran", ( ) => {
    const first = beginUploadStats( "a" );
    const second = beginUploadStats( "b" );
    second.end( );
    const third = beginUploadStats( "c" );
    expect( first.record.peakInFlight ).toEqual( 2 );
    expect( third.record.peakInFlight ).toEqual( 2 );
    first.end( );
    third.end( );
  } );

  it( "ignores media of an upload that has ended", ( ) => {
    const upload = beginUploadStats( "a" );
    upload.end( );
    noteMediaUploaded( "a", 2048, 300 );
    expect( upload.record.mediaItems ).toEqual( 0 );
  } );

  it( "names the cellular generation", async ( ) => {
    jest.mocked( NetInfo.fetch ).mockResolvedValueOnce( {
      type: "cellular",
      details: { cellularGeneration: "4g" },
    } as Awaited<ReturnType<typeof NetInfo.fetch>> );
    expect( await describeConnection( ) ).toEqual( "cellular 4g" );
  } );
} );
