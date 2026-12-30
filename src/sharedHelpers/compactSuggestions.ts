import pick from "lodash/pick";

interface SuggestionPhoto {
  id?: number;
  url?: string | null;
}

interface SuggestionTaxon {
  id: number;
  name: string;
  default_photo?: SuggestionPhoto | null;
  defaultPhoto?: SuggestionPhoto | null;
  representative_photo?: SuggestionPhoto | null;
  taxonPhotos?: { photo: SuggestionPhoto }[];
}

interface HasTaxon {
  taxon: SuggestionTaxon;
}

interface Suggestions<Result extends HasTaxon, Ancestor extends HasTaxon> {
  results: Result[];
  common_ancestor?: Ancestor;
}

const TAXON_KEYS = [
  "ancestor_ids",
  "iconic_taxon_name",
  "is_active",
  "preferred_common_name",
  "rank",
  "rank_level",
];
const PHOTO_KEYS = ["attribution", "hidden", "id", "license_code", "url"];

const compactPhoto = ( photo: SuggestionPhoto | null ) => photo && pick( photo, PHOTO_KEYS );

const compactTaxon = ( taxon: SuggestionTaxon ) => ( {
  id: taxon.id,
  name: taxon.name,
  ...pick( taxon, TAXON_KEYS ),
  ...( taxon.default_photo !== undefined
    && { default_photo: compactPhoto( taxon.default_photo ) } ),
  ...( taxon.defaultPhoto !== undefined
    && { defaultPhoto: compactPhoto( taxon.defaultPhoto ) } ),
  ...( taxon.representative_photo !== undefined
    && { representative_photo: compactPhoto( taxon.representative_photo ) } ),
  ...( taxon.taxonPhotos && {
    taxonPhotos: taxon.taxonPhotos.map( ( { photo } ) => ( { photo: compactPhoto( photo ) } ) ),
  } ),
} );

// Online suggestions with only the taxon fields the app reads. The API applies
// the requested fields to the results but not to the common ancestor, whose
// taxon comes with everything (a copy of itself in each photo, listed taxa,
// etc.), and inaturalistjs repeats the photos under a second name. Together
// they made a response 72 KB on average (cv_cache_sweep, Dec 30).
const compactSuggestions = <Result extends HasTaxon, Ancestor extends HasTaxon>(
  { results, common_ancestor: commonAncestor }: Suggestions<Result, Ancestor>,
) => ( {
    results: results.map( result => ( { ...result, taxon: compactTaxon( result.taxon ) } ) ),
    common_ancestor: commonAncestor && {
      ...commonAncestor,
      taxon: compactTaxon( commonAncestor.taxon ),
    },
  } );

export default compactSuggestions;
