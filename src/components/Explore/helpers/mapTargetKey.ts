import type { ExploreQueryParams } from "components/Explore/helpers/buildQueryParams";

// Identifies the search a map shows, leaving out the sort and paging, which
// don't move the map
const mapTargetKey = ( queryParams: ExploreQueryParams, appliedSearchCount: number ) => {
  const { order_by: _orderBy, order: _order, ...searchParams } = queryParams;
  return JSON.stringify( [searchParams, appliedSearchCount] );
};

export default mapTargetKey;
