import { TAXON_PERSISTABLE_FIELDS } from "api/fields";
import inatjs from "inaturalistjs";
import Identification from "realmModels/Identification";
import rison from "rison-node";

import type { ErrorWithResponse } from "./error";
import handleError from "./error";
import type { ApiOpts, ApiTaxon, ApiUntypedParams } from "./types";

export interface SimilarSpeciesResponse {
  results?: { count: number; taxon: ApiTaxon }[];
}

class FetchResponseError extends Error {
  response?: Response;
}

const PARAMS = {
  fields: Identification.ID_FIELDS,
};

const createIdentification = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    const { results } = await inatjs.identifications.create( { ...PARAMS, ...params }, opts );
    return results;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "createIdentification", opts } },
    );
  }
};

const updateIdentification = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    const { results } = await inatjs.identifications.update( { ...PARAMS, ...params }, opts );
    return results;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "updateIdentification", opts } },
    );
  }
};

// inaturalistjs doesn't have a client method for GET /v1/identifications,
// so this hits the API directly, mirroring how inaturalistjs builds its own
// authenticated GET requests (rison-encoded fields, JWT in Authorization).
const searchIdentifications = async (
  params: { fields?: object; [key: string]: unknown } = {},
  opts: ApiOpts = {},
) => {
  try {
    const { fields, ...queryParams } = params;
    const searchParams = new URLSearchParams( );
    Object.entries( queryParams ).forEach( ( [key, value] ) => {
      if ( value !== undefined && value !== null ) {
        searchParams.append( key, String( value ) );
      }
    } );
    if ( fields ) {
      searchParams.append( "fields", rison.encode( fields ) );
    }
    const headers: { [key: string]: string } = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    if ( opts.api_token ) {
      headers.Authorization = opts.api_token;
    }
    const response = await fetch(
      `https://api.inaturalist.org/v1/identifications?${searchParams.toString( )}`,
      { headers },
    );
    if ( !response.ok ) {
      const error = new FetchResponseError( `Failed to fetch identifications: ${response.status}` );
      error.response = response;
      throw error;
    }
    return await response.json( );
  } catch ( e ) {
    return handleError( e, { context: { functionName: "searchIdentifications", opts } } );
  }
};

// Taxa that observations of taxonId are most often misidentified as, or the
// other way around, most often first. taxonId has to be genus or finer.
const fetchSimilarSpecies = async (
  taxonId: number,
  opts: ApiOpts = {},
): Promise<SimilarSpeciesResponse> => {
  try {
    return await inatjs.identifications.similar_species( {
      taxon_id: taxonId,
      fields: { count: true, taxon: TAXON_PERSISTABLE_FIELDS },
    }, opts );
  } catch ( e ) {
    // handleError throws its own error unless told not to
    throw await handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchSimilarSpecies", taxonId, opts } },
    );
  }
};

export {
  createIdentification,
  fetchSimilarSpecies,
  searchIdentifications,
  updateIdentification,
};
