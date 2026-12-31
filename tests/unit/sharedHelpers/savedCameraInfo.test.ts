import {
  parseCameraInfo, savedTag, shortenCameraInfo, stringifyCameraInfo,
} from "sharedHelpers/savedCameraInfo";

const info = {
  camera: "Canon EOS R7",
  iso: "100",
  metadata: [
    ["DateTimeOriginal", "2026:12:20 10:00:00"],
    ["OffsetTimeOriginal", "-08:00"],
    ["SomeNewTag", "a \"quoted\", [odd] value"],
  ] as [string, string][],
};

describe( "savedCameraInfo", ( ) => {
  it( "saves codes for the names of tags, and reads the names back", ( ) => {
    const saved = stringifyCameraInfo( info );
    // Codes are in saved data, so these must never change
    expect( JSON.parse( saved ).tags ).toEqual( {
      c: "2026:12:20 10:00:00",
      T: "-08:00",
      SomeNewTag: "a \"quoted\", [odd] value",
    } );
    expect( parseCameraInfo( saved ) ).toEqual( info );
  } );

  it( "reads what was saved before there were codes", ( ) => {
    expect( parseCameraInfo( JSON.stringify( info ) ) ).toEqual( info );
    expect( parseCameraInfo( "{\"iso\":\"100\"}" ) ).toEqual( { iso: "100" } );
  } );

  it( "finds a tag in either form", ( ) => {
    [stringifyCameraInfo( info ), JSON.stringify( info )].forEach( json => {
      expect( savedTag( json, "DateTimeOriginal" ) ).toBe( "2026:12:20 10:00:00" );
      expect( savedTag( json, "OffsetTimeOriginal" ) ).toBe( "-08:00" );
      expect( savedTag( json, "OffsetTimeDigitized" ) ).toBeUndefined( );
    } );
  } );

  it( "shortens the old form without losing anything", ( ) => {
    const shortened = shortenCameraInfo( JSON.stringify( info ) );
    expect( shortened ).toBe( stringifyCameraInfo( info ) );
    expect( shortenCameraInfo( shortened ) ).toBe( shortened );
  } );

  it( "leaves alone what it can't shorten safely", ( ) => {
    const twice = JSON.stringify( { iso: "100", metadata: [["Flash", "0"], ["Flash", "1"]] } );
    expect( shortenCameraInfo( twice ) ).toBe( twice );
    expect( shortenCameraInfo( "not json" ) ).toBe( "not json" );
  } );
} );
