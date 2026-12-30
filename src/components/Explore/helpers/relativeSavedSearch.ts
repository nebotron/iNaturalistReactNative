import {
  addDays, differenceInCalendarDays, format, parseISO,
} from "date-fns";
import type { ExploreFilters } from "providers/ExploreContext";
import { withoutUnobservedFilter } from "providers/ExploreContext";
import type { SavedSearch } from "stores/createExploreSearchesSlice";

const DATE_FIELDS = [
  "observed_on",
  "d1",
  "d2",
  "created_on",
  "created_d1",
  "created_d2",
] as const satisfies readonly ( keyof ExploreFilters )[];

// Saved dates are relative to the day the search was saved, so a search saved for "today"
// shows today's observations when it's opened tomorrow. Searches saved before datesAsOf
// existed are anchored to the day they were saved. Also drops the removed
// "Unobserved by me" filter.
const relativeSavedSearch = (
  savedSearch: SavedSearch,
  today: Date = new Date( ),
): SavedSearch => {
  const search = withoutUnobservedFilter( savedSearch );
  const anchor = search.datesAsOf
    ? parseISO( search.datesAsOf )
    : new Date( search.savedAt );
  const offset = differenceInCalendarDays( today, anchor );
  if ( offset === 0 || Number.isNaN( offset ) ) { return search; }

  const filters = { ...search.filters };
  let shifted = false;
  DATE_FIELDS.forEach( field => {
    const value = filters[field];
    if ( !value ) { return; }
    const date = parseISO( value );
    if ( Number.isNaN( date.getTime( ) ) ) { return; }
    // A time range keeps its times of day
    filters[field] = format( addDays( date, offset ), value.includes( "T" )
      ? "yyyy-MM-dd'T'HH:mm"
      : "yyyy-MM-dd" );
    shifted = true;
  } );
  return shifted
    ? { ...search, filters }
    : search;
};

export default relativeSavedSearch;
