import type { Region } from "react-native-maps";
import type { ICONIC_TAXA_GROUP } from "sharedHelpers/iconicTaxaGroupOrder";
import type { MyObservationsSort } from "sharedHelpers/observationsSort";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import { SPECIES_SORT } from "sharedHelpers/speciesSort";
import type { StateCreator } from "zustand";

import type { ExploreSessionSlice } from "./createExploreSessionSlice";

// Everything My Observations needs to remember for the length of a session:
// sort, search, view state, and scroll position. It lives here rather than
// in React because the MyObs component tree gets destroyed constantly: Mortal
// unmounts the whole bottom tab navigator whenever it blurs (camera use or visit
// to ObsEdit), and CustomTabBarContainer resets the navigator on some
// tab presses. State mounted inside the ObsList screen cannot survive either
// one, so the user would lose their sort and search every time.

export interface MyObservationsTaxon {
  id: number;
  name: string;
  preferredCommonName?: string;
  iconUri?: string;
  iconicTaxonName?: string;
}

export interface MyObservationsState {
  observationsSort: MyObservationsSort;
  speciesSort: SPECIES_SORT;
  searchedTaxon: MyObservationsTaxon | null;
  // Set when a species card opened the current search, so the banner's back
  // button can restore the search that was active before it
  previousTaxonSearch: { taxon: MyObservationsTaxon | null } | null;
}

const NONE_CLOSED: Set<ICONIC_TAXA_GROUP> = new Set( );

export const initialMyObservationsState: MyObservationsState = {
  observationsSort: OBSERVATIONS_SORT.DATE_UPLOADED_NEWEST,
  speciesSort: SPECIES_SORT.COUNT_DESC,
  searchedTaxon: null,
  previousTaxonSearch: null,
};

// Taxonomic order sorts on device, so every observation the current search matches gets
// downloaded first. filterKey names the search being downloaded; replacing or clearing this stops
// the download
interface TaxonomicFetchProgress {
  filterKey: string;
  fetched: number;
  total: number;
}

export interface MyObservationsSlice {
  // Sort and search
  myObservations: MyObservationsState;
  updateMyObservations: (
    _updater: ( _previous: MyObservationsState ) => MyObservationsState
  ) => void;

  // State that only relevant while its view is the active view. Kept out
  // of myObservations because the map writes on every pan, and everything
  // reading myObservations would re-render along with it. The closed categories
  // are cleared when the user switches views; the map region survives view
  // switches and is cleared only when the searched taxon changes.
  myObservationsMapRegion: Region | null;
  setMyObservationsMapRegion: ( _region: Region | null ) => void;
  myObservationsClosedIconicTaxaCategories: Set<ICONIC_TAXA_GROUP>;
  setMyObservationsClosedIconicTaxaCategories: ( _closed: Set<ICONIC_TAXA_GROUP> ) => void;
  clearMyObservationsViewState: ( ) => void;

  taxonomicFetch: TaxonomicFetchProgress | null;
  setTaxonomicFetch: ( _progress: TaxonomicFetchProgress | null ) => void;
  // The search we last checked, and downloaded or were told not to, for taxonomic order, so
  // returning to the screen doesn't ask again
  taxonomicFetchCheckedFilterKey: string | null;
  setTaxonomicFetchCheckedFilterKey: ( _filterKey: string | null ) => void;

  // CustomFlashList remembers where each view's list was scrolled to, under
  // myObsScrollKey. This forgets it, so My Observations next opens at the top.
  resetMyObsOffsetToRestore: ( ) => void;

  // Nothing reads or writes these yet. The live values are read straight from
  // MMKV in MyObservationsResults, AddObsButton, and SimpleUploadBannerContainer.
  // Kept here as the destination for MOB-1374, which moves that direct MMKV
  // access into the store.
  // uuids of observations selected to combine; null when not selecting
  combineSelection: string[] | null;
  setCombineSelection: ( _uuids: string[] | null ) => void;

  numOfUserObservations: number;
  setNumOfUserObservations: ( _newNum: number ) => void;
  numOfUserSpecies: number;
  setNumOfUserSpecies: ( _newNum: number ) => void;
}

const SCROLL_KEY_PREFIX = "myObservations:";

// Keyed by view because rows differ in height between them
export const myObsScrollKey = ( layout: string ) => `${SCROLL_KEY_PREFIX}${layout}`;

type ScrollOffsets = Pick<ExploreSessionSlice, "listScrollOffsets">;

const withoutMyObsOffsets = ( { listScrollOffsets }: ScrollOffsets ): ScrollOffsets => ( {
  listScrollOffsets: Object.fromEntries(
    Object.entries( listScrollOffsets ).filter( ( [key] ) => !key.startsWith( SCROLL_KEY_PREFIX ) ),
  ),
} );

const createMyObservationsSlice: StateCreator<
  MyObservationsSlice & ScrollOffsets,
  [],
  [],
  MyObservationsSlice
> = set => ( {
  myObservations: initialMyObservationsState,
  updateMyObservations: updater => set( state => {
    const myObservations = updater( state.myObservations );
    const sameSearch = myObservations.searchedTaxon?.id === state.myObservations.searchedTaxon?.id;
    // A different search or order is a different list, so it starts at the top
    const scrollOffsets = sameSearch
      && myObservations.observationsSort === state.myObservations.observationsSort
      ? {}
      : withoutMyObsOffsets( state );
    if ( sameSearch ) {
      return { myObservations, ...scrollOffsets };
    }
    // The collapsed set of iconic taxa categories will survive a search. headers are hidden while
    // a search is active, and  clearing the search should put the user back in the view they left.
    // Same for sort: we'll re-order only the currently expanded sections.
    return { myObservations, myObservationsMapRegion: null, ...scrollOffsets };
  } ),

  myObservationsMapRegion: null,
  setMyObservationsMapRegion: region => set( { myObservationsMapRegion: region } ),
  myObservationsClosedIconicTaxaCategories: NONE_CLOSED,
  setMyObservationsClosedIconicTaxaCategories: closed => set( {
    myObservationsClosedIconicTaxaCategories: closed,
  } ),
  clearMyObservationsViewState: ( ) => set( {
    myObservationsMapRegion: null,
    myObservationsClosedIconicTaxaCategories: NONE_CLOSED,
  } ),

  taxonomicFetch: null,
  setTaxonomicFetch: progress => set( { taxonomicFetch: progress } ),
  taxonomicFetchCheckedFilterKey: null,
  setTaxonomicFetchCheckedFilterKey: filterKey => set( {
    taxonomicFetchCheckedFilterKey: filterKey,
  } ),

  resetMyObsOffsetToRestore: ( ) => set( withoutMyObsOffsets ),

  combineSelection: null,
  setCombineSelection: uuids => set( { combineSelection: uuids } ),

  numOfUserObservations: 0,
  setNumOfUserObservations: newNum => set( { numOfUserObservations: newNum } ),
  numOfUserSpecies: 0,
  setNumOfUserSpecies: newNum => set( { numOfUserSpecies: newNum } ),
} );

export default createMyObservationsSlice;
