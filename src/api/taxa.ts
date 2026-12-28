import { MATCH_TAXON_FIELDS, PHOTO_FIELDS } from "api/fields";
import inatjs from "inaturalistjs";

import type { ErrorWithResponse, INatApiError } from "./error";
import handleError from "./error";
import type {
  ApiMatchTaxon, ApiOpts, ApiPhotoWithLicense, ApiResponse, ApiUntypedParams,
} from "./types";

const ANCESTOR_FIELDS = {
  default_photo: {
    url: true,
  },
  id: true,
  name: true,
  preferred_common_name: true,
  rank: true,
  rank_level: true,
};

const CHILD_FIELDS = {
  ...ANCESTOR_FIELDS,
  observations_count: true,
};

// These fields should work with all /taxa endpoints
const FIELDS = {
  ancestor_ids: true,
  default_photo: {
    url: true,
  },
  iconic_taxon_name: true,
  name: true,
  preferred_common_name: true,
  rank: true,
  rank_level: true,
  wikipedia_url: true,
};

const PARAMS = {
  fields: FIELDS,
};

export interface TaxonChild {
  id: number;
  name: string;
  preferred_common_name?: string;
  rank: string;
  rank_level: number;
  default_photo?: { url?: string | null } | null;
  observations_count?: number;
}

export const sortTaxonChildren = <T extends Pick<TaxonChild, "observations_count">>(
  children: T[],
): T[] => [...children].sort(
    ( a, b ) => ( b.observations_count ?? 0 ) - ( a.observations_count ?? 0 ),
  );

interface RemoteTaxonWithPhotos {
  taxonPhotos?: ApiPhotoWithLicense[];
  taxon_photos?: ApiPhotoWithLicense[];
}

function mapTaxonPhotoToLocalSchema<T extends ApiPhotoWithLicense>( taxonPhoto: T ): T {
  taxonPhoto.photo.licenseCode = taxonPhoto.photo.licenseCode
    || taxonPhoto.photo.license_code;
  return taxonPhoto;
}
function mapToLocalSchema<T extends RemoteTaxonWithPhotos>( taxon: T ): T {
  taxon.taxonPhotos = taxon?.taxonPhotos?.map( mapTaxonPhotoToLocalSchema );
  taxon.taxon_photos = taxon?.taxon_photos?.map( mapTaxonPhotoToLocalSchema );
  return taxon;
}

// TODO: let callers pass their own `fields`; this replaces them
async function fetchTaxon(
  id: number | number[],
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) {
  try {
    const fetchParams = {
      ...PARAMS,
      ...params,
      fields: {
        ...FIELDS,
        ancestors: ANCESTOR_FIELDS,
        children: CHILD_FIELDS,
        establishment_means: {
          establishment_means: true,
          id: true,
          place: {
            id: true,
            display_name: true,
          },
        },
        listed_taxa: {
          establishment_means: true,
          id: true,
          list: {
            title: true,
          },
          place: {
            id: true,
          },
        },
        taxon_photos: {
          photo: PHOTO_FIELDS,
        },
        wikipedia_summary: true,
      },
    };
    const response = await inatjs.taxa.fetch( id, fetchParams, opts );
    if ( typeof id === "number" ) {
      const results = response?.results;
      if ( !results || results.length === 0 ) return null;

      return mapToLocalSchema( results[0] );
    }
    return response;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchTaxon", id, opts } },
    );
  }
}

interface MatchTaxonParams {
  locale?: string;
}

const fetchMatchTaxon = async (
  id: number,
  params: MatchTaxonParams = {},
  opts: ApiOpts = {},
): Promise<ApiResponse<ApiMatchTaxon> | null | ErrorWithResponse | INatApiError> => {
  try {
    const response = await inatjs.taxa.fetch(
      id,
      { ...params, fields: MATCH_TAXON_FIELDS },
      opts,
    );
    if ( !response ) { return null; }
    return response;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchMatchTaxon", id, opts } },
    );
  }
};
// The most taxa /taxa returns in one page
export const MAX_TAXA_PER_SEARCH = 500;

// Global observation counts for a batch of taxa. Deliberately does not go
// through fetchTaxon: this can run over every species a user has seen, so it
// asks for the two fields it needs instead of ancestors, photos and summaries.
// Searches by id rather than fetching /taxa/:ids, which takes only 30 ids;
// this takes up to MAX_TAXA_PER_SEARCH, and inaturalistjs sends a query too
// long for a URL as a POST.
async function fetchTaxaObservationsCounts(
  ids: number[],
  opts: ApiOpts = {},
) {
  try {
    const response = await inatjs.taxa.search( {
      id: ids.join( "," ),
      per_page: Math.min( ids.length, MAX_TAXA_PER_SEARCH ),
      fields: { id: true, observations_count: true },
    }, opts );
    return response?.results || [];
  } catch ( e ) {
    return handleError( e, {
      context: { functionName: "fetchTaxaObservationsCounts", ids, opts },
    } );
  }
}

// The taxa directly inside a taxon, most observed first
async function fetchTaxonChildren(
  id: number,
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
): Promise<TaxonChild[]> {
  try {
    const response = await inatjs.taxa.fetch( id, {
      ...params,
      fields: { children: CHILD_FIELDS },
    }, opts );
    return sortTaxonChildren( response?.results?.[0]?.children || [] );
  } catch ( e ) {
    await handleError( e as ErrorWithResponse, {
      context: { functionName: "fetchTaxonChildren", id, opts },
    } );
    return [];
  }
}

// Default photos for a batch of taxa, for lists that would otherwise fetch
// each taxon in full at once and get rate limited
async function fetchTaxaBasics(
  ids: number[],
  opts: ApiOpts = {},
  params: ApiUntypedParams = {},
) {
  try {
    const response = await inatjs.taxa.fetch( ids, {
      fields: {
        id: true,
        ancestor_ids: true,
        default_photo: { id: true, url: true },
        iconic_taxon_name: true,
        name: true,
        preferred_common_name: true,
        rank: true,
        rank_level: true,
      },
      ...params,
    }, opts );
    return response?.results || [];
  } catch ( e ) {
    return handleError( e as ErrorWithResponse, {
      context: { functionName: "fetchTaxaBasics", ids, opts },
    } );
  }
}

async function searchTaxa( params: ApiUntypedParams = {}, opts: ApiOpts = {} ) {
  try {
    // matched_term says which name the query hit, e.g. a 4-letter bird code
    const searchParams = { fields: { ...FIELDS, matched_term: true }, ...params };
    const { results } = await inatjs.taxa.search( searchParams, opts );
    return results;
  } catch ( e ) {
    return handleError( e as ErrorWithResponse, { context: { functionName: "searchTaxa", opts } } );
  }
}

export {
  fetchMatchTaxon,
  fetchTaxaBasics,
  fetchTaxaObservationsCounts,
  fetchTaxon,
  fetchTaxonChildren,
  searchTaxa,
};
