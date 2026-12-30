// Collection of helpers that help prepare API request parameters

import type {
  ApiObservationsSearchParams,
  ApiObservationsSearchResponse,
} from "api/types";
import last from "lodash/last";

interface DatePageParam {
  // The day the last observation loaded was observed, YYYY-MM-DD
  date: string;
  // The page of the results from that day on
  page: number;
}

const DEFAULT_PER_PAGE = 20;

export type ExplorePageParam = number | string | DatePageParam | undefined | null;

interface ApiObservationsSearchParamsForInfiniteQuery extends ApiObservationsSearchParams {
  pageParam: ExplorePageParam;
}

// Gets the next page param for Explore given the last page
//
// Pagination using our API is complicated. The page param will only work
// for the first 10k results. Frequently-updated result sets (like the
// default), can potentially show duplicate observations on subsequent
// pages using the page param as well. To avoid both of those issues, we're
// paginating results using the id_below / id_above or d1 / d2 params when
// possible, i.e. when sorting by date created or date observed. Other
// sorts must use the page param and suffer the limitations described
// above.
//
// Date created sorts use id_below / id_above rather than created_d1 /
// created_d2 because observation ids are assigned in upload order
function getNextPageParamForExplore(
  lastPage: ApiObservationsSearchResponse,
  params: ApiObservationsSearchParams,
  lastPageParam?: ExplorePageParam,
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

  // Date observed sorts paginate by day: the API sorts by the day observed
  // first, and by time only within it, and many observations have a day but no
  // time. The next page starts over from the last observation's day, so it can
  // repeat some of that day's observations, which useInfiniteExploreScroll
  // drops. A day with more than a page of observations is paged by number.
  //
  // id_below / id_above can't break ties here, as they'd leave out everything
  // observed earlier but uploaded later.
  if ( orderBy === "observed_on" ) {
    const perPage = params.per_page ?? DEFAULT_PER_PAGE;

    // The API ignores the times of a time range if either end is only a day,
    // so its ends are left as they are and all of it is paged by number. The
    // first page can be smaller than the rest, and is then loaded again in full.
    if ( [params.d1, params.d2].some( bound => bound?.includes( "T" ) ) ) {
      return typeof ( lastPageParam ) === "number"
        ? lastPageParam + 1
        : Math.floor( lastPage.results.length / perPage ) + 1;
    }

    const date = lastObs.observed_on;
    // Observations without a date come last, and no date range includes them
    if ( !date ) return null;

    if (
      typeof ( lastPageParam ) === "object"
      && lastPageParam?.date === date
    ) {
      return { date, page: lastPageParam.page + 1 };
    }
    // Skip the first page of this day if all of it was just loaded
    const loadedFromDay = lastPage.results.filter( obs => obs.observed_on === date ).length;
    return { date, page: Math.floor( loadedFromDay / perPage ) + 1 };
  }

  // Any sort that isn't observed_on or created_at and isn't the default
  // (blank, meaning created_at) should use basic pagination.
  if ( typeof ( orderBy ) === "string" ) {
    return lastPage.page + 1;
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
  } else if (
    newParams.order_by === "observed_on"
    && typeof ( pageParam ) === "object"
    && pageParam
  ) {
    // If we're ordering by date observed, we are paginating by day, and by
    // page number within a day. See getNextPageParamForExplore.
    if ( params.order === "asc" ) {
      newParams.d1 = pageParam.date;
    } else {
      newParams.d2 = pageParam.date;
    }
    newParams.page = pageParam.page;
  } else if ( newParams.order_by === "created_at" && typeof ( pageParam ) === "number" ) {
    // If we're ordering by date created, getNextPageParam will have set the
    // pageParam to the id of the last obs in the previous page
    if ( params.order === "asc" ) {
      newParams.id_above = pageParam;
    } else {
      newParams.id_below = pageParam;
    }
  } else if ( typeof ( newParams.order_by ) === "string" && typeof ( pageParam ) === "number" ) {
    // If this is any kind of sort other than the date sorts and isn't the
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
