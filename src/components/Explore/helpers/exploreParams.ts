// Collection of helpers that help prepare API request parameters

import type {
  ApiObservationsSearchParams,
  ApiObservationsSearchResponse,
} from "api/types";
import last from "lodash/last";

export type ExplorePageParam = number | string | undefined | null;

interface ApiObservationsSearchParamsForInfiniteQuery extends ApiObservationsSearchParams {
  pageParam: ExplorePageParam;
}

// The most results the API pages through by number; it fails past them
const MAX_PAGED_RESULTS = 10_000;

// Gets the next page param for Explore given the last page
//
// Pagination using our API is complicated. The page param will only work
// for the first 10k results. Frequently-updated result sets (like the
// default), can potentially show duplicate observations on subsequent
// pages using the page param as well. To avoid both of those issues, we're
// paginating results using the id_below / id_above params when possible, i.e.
// when sorting by date created. Other sorts must use the page param and
// suffer the limitations described above.
//
// Date created sorts use id_below / id_above rather than created_d1 /
// created_d2 because observation ids are assigned in upload order
//
// Date observed sorts can't use d1 / d2 this way: the API ignores their times
// when the other one is a plain day, observations without a time have nothing
// to continue from, and an id tiebreaker drops every observation made earlier
// but uploaded later
function getNextPageParamForExplore(
  lastPage: ApiObservationsSearchResponse,
  params: ApiObservationsSearchParams,
) {
  const lastObs = last( lastPage.results );
  const orderBy = params.order_by;

  // Returning null tells useInfiniteQuery there is no next page, so the
  // query method should not even run. If there are no observations in the
  // results, we're done and can stop requesting new pages.
  if ( !lastObs ) return null;

  // Date created sorts paginate by id, so we store the id of the last
  // observation as the "page"
  if ( orderBy === "created_at" ) {
    return lastObs.id;
  }

  // Any sort that isn't created_at and isn't the default (blank, meaning
  // created_at) should use basic pagination, as far as the API allows it.
  if ( typeof ( orderBy ) === "string" ) {
    const nextPage = lastPage.page + 1;
    return nextPage * lastPage.per_page > MAX_PAGED_RESULTS
      ? null
      : nextPage;
  }

  // If we got here that means orderBy is undefined or null, i.e. the
  // default sort order by id
  return lastObs?.id;
}

// Actually modifieds the Explore API params before the request to include the
// page params
function addPageParamsForExplore( params: ApiObservationsSearchParamsForInfiniteQuery ) {
  const { pageParam } = params;
  const newParams = { ...params };

  // For the purposes of Explore, an undefined page or a page of 0 is the
  // default state before any data has loaded, so those values mean we're
  // requesting the first page
  const requestingFirstPage = typeof ( pageParam ) === "undefined" || pageParam === 0;
  if ( requestingFirstPage ) {
    // For the first page and only for the first page, we need to retrieve
    // the georaphic bounds of the results so we can pan and zoom the map
    // to contain them
    newParams.return_bounds = true;
  } else if ( newParams.order_by === "created_at" && typeof ( pageParam ) === "number" ) {
    // If we're ordering by date created, getNextPageParam will have set the
    // pageParam to the id of the last obs in the previous page
    if ( params.order === "asc" ) {
      newParams.id_above = pageParam;
    } else {
      newParams.id_below = pageParam;
    }
  } else if ( typeof ( newParams.order_by ) === "string" && typeof ( pageParam ) === "number" ) {
    // If this is any kind of sort other than date created and isn't the
    // default (blank), assume basic pagination using the page param
    newParams.page = pageParam;
  } else {
    // If we're using default sort order by id, getNextPageParam will have
    // set pageParam to a serial id
    newParams.id_below = Number( pageParam );
  }
  return newParams;
}

export {
  addPageParamsForExplore,
  getNextPageParamForExplore,
};
