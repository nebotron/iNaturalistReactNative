import inatTaxon from "inaturalistjs/lib/models/taxon";
import compactSuggestions from "sharedHelpers/compactSuggestions";

const photo = {
  id: 1, url: "https://example.com/square.jpg", attribution: "(c) someone", license_code: "cc-by",
};
const apiTaxon = {
  id: 3,
  name: "Aves",
  rank: "class",
  rank_level: 50,
  ancestor_ids: [1, 3],
  iconic_taxon_name: "Aves",
  preferred_common_name: "Birds",
  is_active: true,
  default_photo: { ...photo, medium_url: "https://example.com/medium.jpg" },
  representative_photo: photo,
  taxon_photos: [{ taxon_id: 3, taxon: { id: 3, name: "Aves" }, photo }],
  listed_taxa: [{ id: 5 }],
};

describe( "compactSuggestions", ( ) => {
  it( "keeps the fields the app reads, once, for results and the common ancestor", ( ) => {
    const taxon = new inatTaxon( apiTaxon ); // eslint-disable-line new-cap
    const compactedTaxon = {
      id: 3,
      name: "Aves",
      rank: "class",
      rank_level: 50,
      ancestor_ids: [1, 3],
      iconic_taxon_name: "Aves",
      preferred_common_name: "Birds",
      is_active: true,
      default_photo: photo,
      defaultPhoto: photo,
      representative_photo: photo,
      taxonPhotos: [{ photo }],
    };
    expect( compactSuggestions( {
      results: [{ combined_score: 90, taxon }],
      common_ancestor: { combined_score: 95, taxon },
    } ) ).toEqual( {
      results: [{ combined_score: 90, taxon: compactedTaxon }],
      common_ancestor: { combined_score: 95, taxon: compactedTaxon },
    } );
  } );

  it( "doesn't add photos the response left out", ( ) => {
    const taxon = { id: 3, name: "Aves" };
    const { results } = compactSuggestions( { results: [{ taxon }] } );
    expect( Object.keys( results[0].taxon ) ).toEqual( ["id", "name"] );
  } );
} );
