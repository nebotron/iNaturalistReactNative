import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import { SPECIES_SORT } from "sharedHelpers/speciesSort";
import { withoutTaxonomicSort } from "stores/useStore";

const taxonomic = { sortBy: "TAXONOMY", speciesSortBy: SPECIES_SORT.TAXONOMY };
const migrated = {
  sortBy: OBSERVATIONS_SORT.DATE_UPLOADED_NEWEST,
  speciesSortBy: SPECIES_SORT.TAXONOMY,
};

describe( "withoutTaxonomicSort", ( ) => {
  it( "gives observations the default sort everywhere, and leaves the species sort", ( ) => {
    const other = { key: "b", sortBy: OBSERVATIONS_SORT.MOST_FAVED };
    expect( withoutTaxonomicSort( {
      exploreSavedSearches: { searches: [{ key: "a", ...taxonomic }, other] },
      lastExploreSearch: taxonomic,
      layout: { hotspotLinkView: taxonomic, screenAfterPhotoEvidence: "Match" },
    } ) ).toEqual( {
      exploreSavedSearches: { searches: [{ key: "a", ...migrated }, other] },
      lastExploreSearch: migrated,
      layout: { hotspotLinkView: migrated, screenAfterPhotoEvidence: "Match" },
    } );
  } );

  it( "handles nothing stored", ( ) => {
    expect( withoutTaxonomicSort( undefined ) ).toBeUndefined( );
    expect( withoutTaxonomicSort( { lastExploreSearch: null } ) )
      .toEqual( { lastExploreSearch: null } );
  } );
} );
