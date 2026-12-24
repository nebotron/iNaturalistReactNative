import buildSectionedGalleryItems from "components/PhotoImporter/helpers/photoGallerySections";

// Timestamps are in seconds; the default section gap is 5 minutes
const node = timestamp => ( { timestamp, image: { uri: `ph://${timestamp}` } } );
const getKey = n => n.image.uri;
const headers = items => items.filter( item => item.type === "header" );

describe( "buildSectionedGalleryItems", ( ) => {
  const photos = [node( 10_000 ), node( 9_990 ), node( 5_000 ), node( 4_990 )];

  it( "shows every section when no more photos can follow", ( ) => {
    expect( headers( buildSectionedGalleryItems( photos, getKey ) ) ).toHaveLength( 2 );
  } );

  it( "withholds the trailing section while a later photo could still join it", ( ) => {
    const items = buildSectionedGalleryItems( photos, getKey, 4_900 );
    expect( headers( items ) ).toHaveLength( 1 );
    expect( items.map( item => item.id ) ).not.toContain( "ph://5000" );
  } );

  it( "shows the trailing section once loaded hidden photos are older than the gap", ( ) => {
    // The photos shown end at 4990, but hidden ones were loaded back to 4000,
    // so nothing still to come can be within 5 minutes of the last shown photo
    const items = buildSectionedGalleryItems( photos, getKey, 4_000 );
    expect( headers( items ) ).toHaveLength( 2 );
  } );

  it( "withholds everything before the first library page has loaded", ( ) => {
    expect( buildSectionedGalleryItems( photos, getKey, Infinity ) ).toHaveLength( 3 );
    expect( buildSectionedGalleryItems( [node( 1 )], getKey, Infinity ) ).toHaveLength( 0 );
  } );
} );
