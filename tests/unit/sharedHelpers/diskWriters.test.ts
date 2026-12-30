import { MMKV } from "react-native-mmkv";
import { countDiskWrite, countMmkvWrites, diskWriterTotals } from "sharedHelpers/diskWriters";

describe( "diskWriters", ( ) => {
  it( "adds up bytes by writer", ( ) => {
    countDiskWrite( "resize", 100 );
    countDiskWrite( "resize", 50 );
    expect( diskWriterTotals( ).resize ).toBe( 150 );
  } );

  it( "counts each MMKV store's writes once, and still makes them", ( ) => {
    const store = new MMKV( { id: "before" } );
    countMmkvWrites( );
    countMmkvWrites( );
    const later = new MMKV( { id: "after" } );
    store.set( "key", "1234567" );
    later.set( "flag", true );

    expect( store.getString( "key" ) ).toBe( "1234567" );
    expect( later.getBoolean( "flag" ) ).toBe( true );
    expect( diskWriterTotals( ) ).toMatchObject( { "mmkv:before": 10, "mmkv:after": 12 } );
  } );
} );
