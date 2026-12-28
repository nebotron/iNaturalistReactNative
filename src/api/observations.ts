import type { ErrorWithResponse, INatApiError } from "api/error";
import handleError from "api/error";
import { ICONIC_TAXA_COUNTS_FIELDS } from "api/fields";
import type {
  ApiDefaultResult,
  ApiMonthOfYearHistogram,
  ApiNotification,
  ApiObservationFilterParams,
  ApiObservationsSearchParams,
  ApiOpts,
  ApiParams,
  ApiPhotoWithLicense,
  ApiResponse,
  ApiUntypedParams,
  ApiUser,
} from "api/types";
import inatjs from "inaturalistjs";
import type { SortDirection } from "types/sorting";

interface RemoteObservationWithPhotos {
  observationPhotos?: ApiPhotoWithLicense[];
  observation_photos?: ApiPhotoWithLicense[];
}

// I tried doing this in Observation.js but got mysterious Realm errors. More
// could be here, but this solves an immediate problem with schema mismatch
function mapObsPhotoToLocalSchema<T extends ApiPhotoWithLicense>( obsPhoto: T ): T {
  obsPhoto.photo.licenseCode = obsPhoto.photo.licenseCode
    || obsPhoto.photo.license_code;
  return obsPhoto;
}
function mapToLocalSchema<T extends RemoteObservationWithPhotos>( observation: T ): T {
  observation.observationPhotos = observation?.observationPhotos?.map( mapObsPhotoToLocalSchema );
  observation.observation_photos = observation?.observation_photos?.map( mapObsPhotoToLocalSchema );
  return observation;
}

const searchObservations = async ( params: ApiUntypedParams = {}, opts: ApiOpts = {} ) => {
  try {
    const response = await inatjs.observations.search( params, opts );
    response.results = response.results.map( mapToLocalSchema );
    return response;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "searchObservations", opts } },
    );
  }
};

const faveObservation = async ( params: ApiUntypedParams = {}, opts: ApiOpts = {} ) => {
  try {
    return await inatjs.observations.fave( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "faveObservation", opts } },
    );
  }
};

const unfaveObservation = async ( params: ApiUntypedParams = {}, opts: ApiOpts = {} ) => {
  try {
    return await inatjs.observations.unfave( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "unfaveObservation", opts } },
    );
  }
};

export interface ObserverCountsParams extends ApiObservationFilterParams {
  order?: ApiObservationsSearchParams["order"];
  order_by?: "observation_count" | "species_count";
}

export interface ApiObserverCount {
  observation_count: number;
  species_count?: number;
  user: ApiUser;
  user_id?: number;
}

const fetchObservers = async (
  params: ObserverCountsParams = {},
  opts: ApiOpts = {},
): Promise<ApiResponse<ApiObserverCount> | null> => {
  try {
    return await inatjs.observations.observers( params, opts );
  } catch ( e ) {
    await handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchObservers", opts } },
    );
    return null;
  }
};

const fetchRemoteObservation = async (
  uuid: string,
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    const response = await inatjs.observations.fetch(
      uuid,
      params,
      opts,
    );
    if ( !response ) { return null; }
    const { results } = response;
    if ( results?.length > 0 ) {
      return mapToLocalSchema( results[0] );
    }
    return null;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchRemoteObservation", uuid, opts } },
    );
  }
};

const fetchRemoteObservations = async (
  uuids: string[],
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    const response = await inatjs.observations.fetch(
      uuids,
      params,
      opts,
    );
    if ( !response ) { return null; }
    const { results } = response;
    if ( results?.length > 0 ) {
      return results.map( mapToLocalSchema );
    }
    return null;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchRemoteObservations", uuids, opts } },
    );
  }
};

const markAsReviewed = async ( params: ApiUntypedParams = {}, opts: ApiOpts = {} ) => {
  try {
    return await inatjs.observations.review( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "markAsReviewed", opts } },
    );
  }
};

const markAsUnreviewed = async ( params: ApiUntypedParams = {}, opts: ApiOpts = {} ) => {
  try {
    return await inatjs.observations.unreview( params, opts );
  } catch ( e ) {
    return handleError( e, { context: { functionName: "markAsUnreviewed", opts } } );
  }
};

const markObservationUpdatesViewed = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    return await inatjs.observations.viewedUpdates( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "markObservationUpdatesViewed", opts } },
    );
  }
};

const createObservation = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    return await inatjs.observations.create( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "createObservation", opts } },
    );
  }
};

const updateObservation = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    return await inatjs.observations.update( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "updateObservation", opts } },
    );
  }
};

// TODO: replace this. It doesn't do anything specific to creating or updateing
// evidence, it just wraps an API call, so it could be renamed
// to "callEndpoint", or maybe we should preserve abstraction from inatjs and
// not accept an inatjs endpoint and replace this with several functions
const createOrUpdateEvidence = async <P extends ApiUntypedParams, O extends ApiOpts, T>(
  apiEndpoint: ( params: P, opts: O ) => Promise<T>,
  params: P,
  opts: O,
) => {
  try {
    return await apiEndpoint( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "createOrUpdateEvidence", opts } },
    );
  }
};

// Accepts only a user_id for now, but could be widened to accept a login string or an array of
// ids or logins. This endpoint was created to assist with building the grouped-by-iconic-taxa
// view for My Observations, so for now, narrowing to number only is a deliberate simplification
// for what this feature actually needs.
export interface IconicTaxaCountsParams extends ApiParams {
  user_id?: number;
}

export interface IconicTaxonCountResult {
  count: number;
  taxon: { name: string } | null;
}

const fetchIconicTaxaCounts = async (
  params: IconicTaxaCountsParams = {},
  opts: ApiOpts = {},
): Promise<ApiResponse<IconicTaxonCountResult> | null | ErrorWithResponse | INatApiError> => {
  try {
    return await inatjs.observations.iconicTaxaCounts(
      { fields: ICONIC_TAXA_COUNTS_FIELDS, ...params },
      opts,
    );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchIconicTaxaCounts", opts } },
    );
  }
};

// How many matching observations were observed in each month of the year
const fetchMonthOfYearHistogram = async (
  params: ApiObservationFilterParams = {},
  opts: ApiOpts = {},
): Promise<ApiMonthOfYearHistogram | null | ErrorWithResponse | INatApiError> => {
  try {
    const response = await inatjs.observations.histogram(
      { ...params, interval: "month_of_year" },
      opts,
    );
    if ( !response ) { return null; }
    return response;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchMonthOfYearHistogram", opts } },
    );
  }
};

export interface IdentifierCountsParams extends ApiObservationFilterParams {
  order?: ApiObservationsSearchParams["order"];
  order_by?: ApiObservationsSearchParams["order_by"];
}

export interface ApiIdentifierCount {
  count: number;
  user: ApiUser;
  user_id?: number;
}

const fetchIdentifiers = async (
  params: IdentifierCountsParams = {},
  opts: ApiOpts = {},
): Promise<ApiResponse<ApiIdentifierCount> | null> => {
  try {
    return await inatjs.observations.identifiers( params, opts );
  } catch ( e ) {
    await handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchIdentifiers", opts } },
    );
    return null;
  }
};

const fetchObservationUpdates = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  // Same endpoint, same guarantee, as fetchUnviewedObservationUpdates
  // below: /observations/updates 401s without a token, and getJWT() can return
  // null while isLoggedIn() is true. The app log has that 401, with
  // opts.api_token null.
  if ( !opts?.api_token ) return null;
  try {
    const { results } = await inatjs.observations.updates( params, opts );
    return results;
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchObservationUpdates", opts } },
    );
  }
};

// The unviewed updates themselves, with total_results counting all of them
const fetchUnviewedObservationUpdates = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
): Promise<ApiResponse<ApiNotification> | null> => {
  // This endpoint always 401s without a token. isLoggedIn() can be true (an
  // accessToken exists) while getJWT() returns null because a JWT refresh
  // failed, so the query still fires tokenless. Skip the guaranteed-failing
  // request rather than logging an auth error on every background poll.
  if ( !opts?.api_token ) return null;
  try {
    return await inatjs.observations.updates( {
      ...params,
      viewed: false,
    }, opts );
  } catch ( e ) {
    return handleError( e as ErrorWithResponse, {
      context: {
        functionName: "fetchUnviewedObservationUpdates",
        opts,
      },
    } );
  }
};

const deleteRemoteObservation = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    return await inatjs.observations.delete( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "deleteRemoteObservation", opts } },
    );
  }
};

export interface SpeciesCountsParams extends ApiParams {
  iconic_taxa?: string;
  lat?: number;
  lng?: number;
  radius?: number;
  verifiable?: boolean;
  order?: SortDirection;
  order_by?: "count";
  project_id?: number;
  taxon_id?: number | number[];
  user_id?: number;
}

const fetchSpeciesCounts = async <T = ApiDefaultResult>(
  params: SpeciesCountsParams = {},
  opts: ApiOpts = {},
): Promise<ApiResponse<T> | null | ErrorWithResponse | INatApiError> => {
  try {
    return inatjs.observations.speciesCounts( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchSpeciesCounts", opts } },
    );
  }
};

export interface ObservedTaxon {
  id: number;
  name?: string;
  rank?: string;
  rank_level?: number;
  parent_id?: number | null;
  direct_obs_count?: number;
}

// Every taxon that observations matching the params are of, along with all of their ancestors,
// in one unpaginated response. It never includes common names, even when asked. It can run to
// tens of thousands of taxa, so ask for only the fields needed.
const fetchObservedTaxonomy = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
): Promise<ObservedTaxon[]> => {
  try {
    const response = await inatjs.observations.taxonomy( params, opts );
    return response?.results || [];
  } catch ( e ) {
    await handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchObservedTaxonomy", opts } },
    );
    return [];
  }
};

const checkForDeletedObservations = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    return await inatjs.observations.deleted( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "checkForDeletedObservations", opts } },
    );
  }
};

const fetchSubscriptions = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    return inatjs.observations.subscriptions( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "fetchSubscriptions", opts } },
    );
  }
};

const createSubscription = async (
  params: ApiUntypedParams = {},
  opts: ApiOpts = {},
) => {
  try {
    return inatjs.observations.subscribe( params, opts );
  } catch ( e ) {
    return handleError(
      e as ErrorWithResponse,
      { context: { functionName: "createSubscription", opts } },
    );
  }
};

export {
  checkForDeletedObservations,
  createObservation,
  createOrUpdateEvidence,
  createSubscription,
  deleteRemoteObservation,
  faveObservation,
  fetchIconicTaxaCounts,
  fetchIdentifiers,
  fetchMonthOfYearHistogram,
  fetchObservationUpdates,
  fetchObservedTaxonomy,
  fetchObservers,
  fetchRemoteObservation,
  fetchRemoteObservations,
  fetchSpeciesCounts,
  fetchSubscriptions,
  fetchUnviewedObservationUpdates,
  markAsReviewed,
  markAsUnreviewed,
  markObservationUpdatesViewed,
  searchObservations,
  unfaveObservation,
  updateObservation,
};
