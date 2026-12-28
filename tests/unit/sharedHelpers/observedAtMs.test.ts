import observedAtMs from "sharedHelpers/observedAtMs";

const photo = ( taken: string, offset?: string ) => ( {
  cameraInfo: JSON.stringify( {
    camera: "Canon EOS R7",
    metadata: [
      ["DateTimeOriginal", taken],
      ...( offset
        ? [["OffsetTimeOriginal", offset]]
        : [] ),
    ],
  } ),
} );

describe( "observedAtMs", ( ) => {
  it.each( [
    ["-05:00", "2026-12-20T18:00:07Z"],
    ["+05:30", "2026-12-20T07:30:07Z"],
    // At least one of these isn't the zone the tests run in
    ["+00:00", "2026-12-20T13:00:07Z"],
  ] )( "reads the clock time in the photo's zone, %s", ( offset, expected ) => {
    expect( observedAtMs( {
      observed_on_string: "2026-12-20T13:00:07",
      observationPhotos: [photo( "2026:12:20 13:00:07", offset )],
    } ) ).toBe( Date.parse( expected ) );
  } );

  it( "still knows the zone once the date picker has dropped the seconds", ( ) => {
    expect( observedAtMs( {
      observed_on_string: "2026-12-20T13:00",
      observationPhotos: [photo( "2026:12:20 13:00:45", "-05:00" )],
    } ) ).toBe( Date.parse( "2026-12-20T18:00:00Z" ) );
  } );

  it( "uses the photo that has the observation's time", ( ) => {
    expect( observedAtMs( {
      observed_on_string: "2026-12-20T13:00:00",
      observationPhotos: [
        { cameraInfo: null },
        photo( "2026:12:19 09:00:00", "+09:00" ),
        photo( "2026:12:20 13:00:00", "-05:00" ),
      ],
    } ) ).toBe( Date.parse( "2026-12-20T18:00:00Z" ) );
  } );

  it( "takes the photo's time when only the date is known", ( ) => {
    expect( observedAtMs( {
      observed_on: "2026-12-20",
      observationPhotos: [photo( "2026:12:20 13:00:00", "-05:00" )],
    } ) ).toBe( Date.parse( "2026-12-20T18:00:00Z" ) );
  } );

  it( "keeps a zone stated in the time itself", ( ) => {
    expect( observedAtMs( {
      observed_on_string: "2026-12-20T13:00:00+01:00",
      observationPhotos: [photo( "2026:12:20 13:00:00", "-05:00" )],
    } ) ).toBe( Date.parse( "2026-12-20T12:00:00Z" ) );
  } );

  it.each( [
    ["no photo recorded a zone", photo( "2026:12:20 13:00:00" )],
    ["the user changed the time", photo( "2026:12:20 09:00:00", "-05:00" )],
  ] )( "falls back to the phone's zone when %s", ( _reason, obsPhoto ) => {
    expect( observedAtMs( {
      observed_on_string: "2026-12-20T13:00:00",
      observationPhotos: [obsPhoto],
    } ) ).toBe( new Date( 2026, 11, 20, 13 ).getTime( ) );
  } );

  it( "is NaN without a time", ( ) => {
    expect( observedAtMs( {} ) ).toBeNaN( );
  } );
} );
