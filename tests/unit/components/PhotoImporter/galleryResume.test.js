import {
  buildGalleryResume,
  clearGalleryResume,
  getGalleryResumeClearCount,
  getLastGalleryResume,
  parseGalleryResume,
  setLastGalleryResume,
} from "components/PhotoImporter/helpers/galleryResume";

describe( "buildGalleryResume", ( ) => {
  it( "resumes at the newest photo shown", ( ) => {
    expect( buildGalleryResume( "token", [
      { timestamp: 500, hidden: true },
      { timestamp: 400, hidden: false },
      { timestamp: 450, hidden: false },
      { timestamp: 300, hidden: false },
    ] ) ).toEqual( { token: "token", resumeTimestamp: 450 } );
  } );

  it( "records nothing when no photo is shown, or without a change token", ( ) => {
    expect( buildGalleryResume( "token", [{ timestamp: 500, hidden: true }] ) ).toBeNull( );
    expect( buildGalleryResume( null, [{ timestamp: 500, hidden: false }] ) ).toBeNull( );
  } );
} );

describe( "saving the resume", ( ) => {
  const resume = { token: "token", resumeTimestamp: 300.5 };

  it( "reads back what it wrote", ( ) => {
    expect( parseGalleryResume( JSON.stringify( resume ) ) ).toEqual( resume );
  } );

  it( "ignores anything it can't read", ( ) => {
    expect( parseGalleryResume( undefined ) ).toBeNull( );
    expect( parseGalleryResume( "not json" ) ).toBeNull( );
    expect( parseGalleryResume( JSON.stringify( { token: "t" } ) ) ).toBeNull( );
  } );

  it( "keeps the last resume set, and forgets it when cleared", ( ) => {
    setLastGalleryResume( resume );
    expect( getLastGalleryResume( ) ).toEqual( resume );
    const clears = getGalleryResumeClearCount( );
    clearGalleryResume( );
    expect( getLastGalleryResume( ) ).toBeNull( );
    expect( getGalleryResumeClearCount( ) ).toBe( clears + 1 );
  } );
} );
