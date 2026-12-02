import {
  firstPosterPhoto,
  isPosterLicense,
  toPosterPhoto,
} from "components/Explore/helpers/posterPhotos";

const photo = ( licenseCode: string | null ) => ( {
  url: "https://inaturalist-open-data.s3.amazonaws.com/photos/1/square.jpg",
  attribution: "(c) someone, some rights reserved",
  license_code: licenseCode,
} );

describe( "isPosterLicense", ( ) => {
  it.each( ["cc0", "cc-by", "cc-by-sa", "cc-by-nc", "cc-by-nc-sa", "CC-BY"] )(
    "allows %s",
    code => expect( isPosterLicense( code ) ).toBe( true ),
  );

  it.each( ["cc-by-nd", "cc-by-nc-nd", "", null, undefined] )(
    "doesn't allow %s",
    code => expect( isPosterLicense( code ) ).toBe( false ),
  );
} );

describe( "toPosterPhoto", ( ) => {
  it( "uses a bigger size of the photo", ( ) => {
    expect( toPosterPhoto( photo( "cc-by" ) )?.url )
      .toBe( "https://inaturalist-open-data.s3.amazonaws.com/photos/1/small.jpg" );
  } );

  it( "keeps the attribution and license", ( ) => {
    expect( toPosterPhoto( photo( "CC-BY-NC" ) ) ).toMatchObject( {
      attribution: "(c) someone, some rights reserved",
      licenseCode: "cc-by-nc",
    } );
  } );

  it( "leaves out photos with all rights reserved", ( ) => {
    expect( toPosterPhoto( photo( null ) ) ).toBeNull( );
  } );

  it( "leaves out photos without an attribution", ( ) => {
    expect( toPosterPhoto( { ...photo( "cc-by" ), attribution: null } ) ).toBeNull( );
  } );
} );

describe( "firstPosterPhoto", ( ) => {
  it( "skips photos the poster can't use", ( ) => {
    const photos = [photo( null ), photo( "cc-by-nd" ), { ...photo( "cc0" ), attribution: "B" }];
    expect( firstPosterPhoto( photos )?.attribution ).toBe( "B" );
  } );

  it( "is null when none can be used", ( ) => {
    expect( firstPosterPhoto( [photo( null ), null] ) ).toBeNull( );
  } );
} );
