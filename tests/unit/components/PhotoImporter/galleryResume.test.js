import {
  buildGalleryResume,
  resumeInvalidReason,
} from "components/PhotoImporter/helpers/galleryResume";

const node = ( timestamp, hidden ) => ( {
  timestamp,
  uri: `ph://${timestamp}`,
  deviceKey: `ph://${timestamp}`,
  hidden,
} );

describe( "buildGalleryResume", ( ) => {
  it( "skips the hidden photos above the first shown one", ( ) => {
    const resume = buildGalleryResume(
      "token",
      [node( 500, true ), node( 400, true ), node( 300, false ), node( 200, true )],
      null,
    );
    expect( resume ).toEqual( {
      token: "token",
      newestTimestamp: 500,
      resumeTimestamp: 300,
      skipped: new Map( [["ph://500", "ph://500"], ["ph://400", "ph://400"]] ),
    } );
  } );

  it( "records nothing when the newest photo is shown, or nothing is", ( ) => {
    expect( buildGalleryResume( "token", [node( 500, false )], null ) ).toBeNull( );
    expect( buildGalleryResume( "token", [node( 500, true )], null ) ).toBeNull( );
  } );

  it( "records nothing without a change token", ( ) => {
    expect( buildGalleryResume( null, [node( 500, true ), node( 400, false )], null ) )
      .toBeNull( );
  } );

  it( "carries over the photos a resumed open skipped when it shows from below them", ( ) => {
    const previous = buildGalleryResume(
      "old",
      [node( 500, true ), node( 300, false )],
      null,
    );
    // Reopened: one new hidden photo at 600, and the photo at 300 now saved
    const resume = buildGalleryResume(
      "new",
      [node( 600, true ), node( 300, true ), node( 250, false )],
      previous,
    );
    expect( resume.newestTimestamp ).toBe( 600 );
    expect( resume.resumeTimestamp ).toBe( 250 );
    expect( [...resume.skipped.keys( )].sort( ) )
      .toEqual( ["ph://300", "ph://500", "ph://600"] );
  } );

  it( "drops the old skipped photos when a newer photo is the first shown", ( ) => {
    const previous = buildGalleryResume( "old", [node( 500, true ), node( 300, false )], null );
    const resume = buildGalleryResume(
      "new",
      [node( 700, true ), node( 600, false ), node( 300, false )],
      previous,
    );
    expect( resume.resumeTimestamp ).toBe( 600 );
    expect( [...resume.skipped.keys( )] ).toEqual( ["ph://700"] );
  } );
} );

describe( "resumeInvalidReason", ( ) => {
  const resume = buildGalleryResume(
    "token",
    [node( 500, true ), node( 400, true ), node( 300, false )],
    null,
  );
  const allHidden = ( ) => true;

  it( "allows changes outside the skipped stretch and to skipped photos", ( ) => {
    const changed = [
      { uri: "ph://new", timestamp: 900 },
      { uri: "ph://imported", timestamp: 300 },
      { uri: "ph://old", timestamp: 100 },
      { uri: "ph://400", timestamp: 400 },
    ];
    expect( resumeInvalidReason( resume, changed, allHidden ) ).toBeNull( );
  } );

  it( "rejects a photo that appeared inside the skipped stretch", ( ) => {
    const changed = [{ uri: "ph://sdcard", timestamp: 450 }];
    expect( resumeInvalidReason( resume, changed, allHidden ) ).toBe( "changed" );
  } );

  it( "rejects a skipped photo that is no longer hidden", ( ) => {
    expect( resumeInvalidReason( resume, [], key => key !== "ph://400" ) ).toBe( "unhidden" );
  } );
} );
