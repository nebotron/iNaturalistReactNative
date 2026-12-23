import type { Region } from "react-native-maps";
import type { ICONIC_TAXA_GROUP } from "sharedHelpers/iconicTaxaGroupOrder";
import type { MyObservationsSort } from "sharedHelpers/observationsSort";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import { SPECIES_SORT } from "sharedHelpers/speciesSort";
import type { StateCreator } from "zustand";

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

  // Scroll position so we can put the user back where they were when they
  // return from the NoBottomTabStackNavigator. The live offset changes on every
  // scroll event and nothing renders it, so it isn't state: a set( ) per event
  // ran every store subscriber's selector and persist's partialize (~4% of all
  // sampled JS CPU in js_cpu_summary/cpu_profile, Nov 25-27).
  setMyObsOffset: ( _newOffset: number ) => void;
  myObsOffsetToRestore: number;
  setMyObsOffsetToRestore: ( ) => void;
  resetMyObsOffsetToRestore: ( ) => void;
  // For a list that just mounted: the offset it should start at, handed out only
  // once so later mounts start at the top. The live offset starts over with it,
  // because a list that mounts at the top doesn't send a scroll event to say so.
  takeMyObsOffsetToRestore: ( ) => number;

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

let liveMyObsOffset = 0;

const createMyObservationsSlice: StateCreator<MyObservationsSlice> = ( set, get ) => ( {
  myObservations: initialMyObservationsState,
  updateMyObservations: updater => set( state => {
    const myObservations = updater( state.myObservations );
    if ( myObservations.searchedTaxon?.id === state.myObservations.searchedTaxon?.id ) {
      return { myObservations };
    }
    // The collapsed set of iconic taxa categories will survive a search. headers are hidden while
    // a search is active, and  clearing the search should put the user back in the view they left.
    // Same for sort: we'll re-order only the currently expanded sections.
    return { myObservations, myObservationsMapRegion: null };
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

  setMyObsOffset: newOffset => { liveMyObsOffset = newOffset; },
  myObsOffsetToRestore: 0,
  setMyObsOffsetToRestore: ( ) => set( { myObsOffsetToRestore: liveMyObsOffset } ),
  resetMyObsOffsetToRestore: ( ) => set( { myObsOffsetToRestore: 0 } ),
  takeMyObsOffsetToRestore: ( ) => {
    const offset = get( ).myObsOffsetToRestore;
    liveMyObsOffset = offset;
    if ( offset ) set( { myObsOffsetToRestore: 0 } );
    return offset;
  },

  combineSelection: null,
  setCombineSelection: uuids => set( { combineSelection: uuids } ),

  numOfUserObservations: 0,
  setNumOfUserObservations: newNum => set( { numOfUserObservations: newNum } ),
  numOfUserSpecies: 0,
  setNumOfUserSpecies: newNum => set( { numOfUserSpecies: newNum } ),
} );

export default createMyObservationsSlice;
