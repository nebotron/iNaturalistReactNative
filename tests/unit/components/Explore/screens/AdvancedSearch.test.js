import { screen, userEvent } from "@testing-library/react-native";
import { OBSERVATIONS_TAB, SPECIES_TAB } from "appConstants/tabs";
import { EXPLORE_LAYOUT_KEY } from "components/Explore/hooks/useExploreDisplaySettings";
import AdvancedSearch from "components/Explore/screens/AdvancedSearch";
import initI18next from "i18n/initI18next";
import i18next from "i18next";
import {
  DATE_OBSERVED,
  defaultExploreFilters,
  EXPLORE_ACTION,
  EXPLORE_PLACE_MODE,
  initialExploreState,
  WILD_STATUS,
} from "providers/ExploreContext";
import React from "react";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import { zustandStorage } from "stores/useStore";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";
import { savedSearch, setSavedSearches } from "tests/helpers/savedSearch";

const mockGoBack = jest.fn( );
const mockTabStack = {
  getState: ( ) => ( {
    index: 1,
    routes: [
      { key: "root-explore", name: "RootExplore" },
      { key: "hotspot-explore", name: "Explore" },
    ],
  } ),
  dispatch: jest.fn( ),
  goBack: jest.fn( ),
};
const mockPopTo = jest.fn( );
jest.mock( "@react-navigation/native", ( ) => {
  const actualNav = jest.requireActual( "@react-navigation/native" );
  return {
    ...actualNav,
    useNavigation: ( ) => ( {
      goBack: mockGoBack,
      navigate: jest.fn( ),
      popTo: mockPopTo,
      push: jest.fn( ),
      canGoBack: ( ) => true,
      getParent: ( ) => mockTabStack,
    } ),
  };
} );

const mockDispatch = jest.fn( );
let mockFromHotspot = false;
jest.mock( "providers/ExploreContext", ( ) => {
  const actual = jest.requireActual( "providers/ExploreContext" );
  return {
    ...actual,
    useExplore: jest.fn( ),
    useExploreFromHotspot: ( ) => mockFromHotspot,
  };
} );
const { useExplore } = require( "providers/ExploreContext" );

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );
const useCurrentUser = require( "sharedHooks/useCurrentUser" ).default;

jest.mock( "sharedHooks/useIconicTaxa", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );
const useIconicTaxa = require( "sharedHooks/useIconicTaxa" ).default;

const CURRENT_USER = factory( "LocalUser", {
  id: 99,
  login: "tester",
  prefers_common_names: true,
  prefers_scientific_name_first: false,
} );

const TAXON = {
  id: 745,
  name: "Silphium perfoliatum",
  preferred_common_name: "Cup Plant",
  rank: "species",
  rank_level: 10,
};

const BIRDS = {
  id: 3,
  name: "Aves",
  preferred_common_name: "Birds",
  rank: "class",
  rank_level: 50,
  iconic_taxon_name: "Aves",
};

const PLANTS = {
  id: 47126,
  name: "Plantae",
  preferred_common_name: "Plants",
  rank: "kingdom",
  rank_level: 70,
  iconic_taxon_name: "Plantae",
};

const USER = factory( "RemoteUser", { id: 7, login: "seth_msp" } );
const PROJECT = factory( "RemoteProject", {
  id: 9,
  title: "InverteFest",
  project_type: "collection",
} );
const PLACE = { id: 1, display_name: "Monterey, CA, US" };
const BOUNDS = {
  swlat: 1, swlng: 2, nelat: 3, nelng: 4,
};

// Stands in for the Realm collection of iconic taxa the chooser looks up by name.
const iconicTaxaCollection = taxa => ( {
  filtered: ( _query, name ) => taxa.filter(
    taxon => taxon.name.toLowerCase( ) === name.toLowerCase( ),
  ),
  length: taxa.length,
} );

const setExploreState = ( { filters, ...overrides } = {} ) => {
  useExplore.mockReturnValue( {
    dispatch: mockDispatch,
    state: {
      ...initialExploreState,
      ...overrides,
      filters: { ...defaultExploreFilters, ...filters },
    },
  } );
};

const actor = userEvent.setup( );

const t = key => i18next.t( key );

const pressSearch = ( ) => actor.press( screen.getByTestId( "AdvancedSearch.searchButton" ) );

const qualityGrade = key => screen.getByRole( "checkbox", { name: t( key ) } );

const committedSearch = ( ) => mockDispatch.mock.calls
  .map( ( [action] ) => action )
  .find( action => action.type === EXPLORE_ACTION.APPLY_SEARCH )
  ?.search;

const committedFilters = ( ) => committedSearch( )?.filters;

beforeAll( async ( ) => {
  await initI18next( );
} );

beforeEach( ( ) => {
  mockGoBack.mockClear( );
  mockPopTo.mockClear( );
  mockDispatch.mockClear( );
  mockTabStack.dispatch.mockClear( );
  mockTabStack.goBack.mockClear( );
  mockFromHotspot = false;
  useCurrentUser.mockReturnValue( CURRENT_USER );
  useIconicTaxa.mockReturnValue( iconicTaxaCollection( [BIRDS, PLANTS] ) );
  setExploreState( );
  setSavedSearches( [] );
} );

// The lower sections are added once the screen has been drawn without them,
// which the first time can take a busy machine over the default 1 s
const findLowerSection = heading => screen.findByText( t( heading ), {}, { timeout: 10_000 } );

const renderScreen = async ( ) => {
  renderComponent( <AdvancedSearch /> );
  await findLowerSection( "PHOTO-LICENSING" );
};

describe( "AdvancedSearch screen", ( ) => {
  it( "draws the top of the form before building the rest", async ( ) => {
    renderComponent( <AdvancedSearch /> );

    expect( screen.getByText( t( "SORT-OBSERVATIONS" ) ) ).toBeVisible( );
    expect( screen.queryByText( t( "QUALITY-GRADE" ) ) ).toBeNull( );
    expect( await findLowerSection( "QUALITY-GRADE" ) ).toBeVisible( );
  } );

  it( "renders a section for every filter", async ( ) => {
    await renderScreen( );

    expect( screen.getByTestId( "AdvancedSearch" ) ).toBeVisible( );
    [
      "TAXON",
      "LOCATION",
      "SORT-OBSERVATIONS",
      "QUALITY-GRADE",
      "USER",
      "PROJECT",
      "TAXONOMIC-RANKS",
      "DATE-OBSERVED",
      "DATE-UPLOADED",
      "MEDIA",
      "ESTABLISHMENT-MEANS",
      "WILD-STATUS",
      "REVIEWED",
      "PHOTO-LICENSING",
    ].forEach( heading => {
      expect( screen.getByText( t( heading ) ) ).toBeVisible( );
    } );
  } );

  it( "hides the reviewed section when logged out", async ( ) => {
    useCurrentUser.mockReturnValue( null );
    await renderScreen( );

    expect( screen.queryByText( t( "REVIEWED" ) ) ).toBeNull( );
    expect( screen.getByText( t( "WILD-STATUS" ) ) ).toBeVisible( );
  } );

  it( "closes without committing anything", async ( ) => {
    await renderScreen( );

    await actor.press( screen.getByTestId( "AdvancedSearch.back" ) );

    expect( mockGoBack ).toHaveBeenCalled( );
    expect( mockDispatch ).not.toHaveBeenCalled( );
  } );

  describe( "leaving with unsaved changes", ( ) => {
    it( "stays put when the discard is canceled", async ( ) => {
      await renderScreen( );
      await actor.press( screen.getByText( t( "Casual--quality-grade" ) ) );

      await actor.press( screen.getByTestId( "AdvancedSearch.back" ) );
      await actor.press( screen.getByText( t( "CANCEL" ) ) );

      expect( mockGoBack ).not.toHaveBeenCalled( );
      expect( screen.queryByText( t( "DISCARD-FILTER-CHANGES" ) ) ).toBeNull( );
    } );

    it( "asks before going back and goes back on discard", async ( ) => {
      await renderScreen( );
      await actor.press( screen.getByText( t( "Casual--quality-grade" ) ) );

      await actor.press( screen.getByTestId( "AdvancedSearch.back" ) );

      expect( mockGoBack ).not.toHaveBeenCalled( );
      await actor.press( screen.getByText( t( "DISCARD-CHANGES" ) ) );
      expect( mockGoBack ).toHaveBeenCalled( );
    } );
  } );

  describe( "seeding from the current explore search", ( ) => {
    it( "shows the taxon subject and place already in effect", async ( ) => {
      setExploreState( {
        subject: { type: "taxon", taxon: TAXON },
        location: { placeMode: EXPLORE_PLACE_MODE.PLACE, place: PLACE },
      } );
      await renderScreen( );

      expect( screen.getByText( "Cup Plant" ) ).toBeVisible( );
      expect( screen.getByText( PLACE.display_name ) ).toBeVisible( );
      expect( screen.queryByText( t( "SEARCH-FOR-A-TAXON" ) ) ).toBeNull( );
    } );

    it( "checks the quality grades that are in effect", async ( ) => {
      await renderScreen( );

      expect( qualityGrade( "Research-Grade--quality-grade" ) ).toBeChecked( );
      expect( qualityGrade( "Needs-ID--quality-grade" ) ).toBeChecked( );
      expect( qualityGrade( "Casual--quality-grade" ) ).not.toBeChecked( );
    } );

    it( "shows a user subject in the user section", async ( ) => {
      setExploreState( { subject: { type: "user", user: USER } } );
      await renderScreen( );

      expect( screen.getByText( USER.login ) ).toBeVisible( );
      expect( screen.queryByText( t( "FILTER-BY-A-USER" ) ) ).toBeNull( );
    } );

    it( "shows a project subject in the project section", async ( ) => {
      setExploreState( { subject: { type: "project", project: PROJECT } } );
      await renderScreen( );

      expect( screen.getByText( PROJECT.title ) ).toBeVisible( );
      expect( screen.queryByText( t( "FILTER-BY-A-PROJECT" ) ) ).toBeNull( );
    } );

    it( "shows the unknown subject as an unknown taxon", async ( ) => {
      setExploreState( { subject: { type: "unknown" } } );
      await renderScreen( );

      expect( screen.getByText( t( "Unknown--taxon" ) ) ).toBeVisible( );
    } );
  } );

  describe( "editing the taxon", ( ) => {
    it( "removes a carried taxon", async ( ) => {
      setExploreState( { subject: { type: "taxon", taxon: TAXON } } );
      await renderScreen( );

      await actor.press( screen.getByLabelText( t( "Remove-taxon-filter" ) ) );

      expect( screen.queryByText( "Cup Plant" ) ).toBeNull( );
      expect( screen.getByText( t( "SEARCH-FOR-A-TAXON" ) ) ).toBeVisible( );

      await pressSearch( );
      expect( committedSearch( ).subject ).toBeNull( );
    } );

    it( "picks an iconic taxon from the chooser", async ( ) => {
      await renderScreen( );

      await actor.press( screen.getByTestId( "INatIconButton.IconicTaxonButton.aves" ) );

      expect( screen.getByText( "Birds" ) ).toBeVisible( );

      await pressSearch( );
      expect( committedSearch( ).subject ).toEqual( {
        type: "taxon",
        taxon: expect.objectContaining( { id: BIRDS.id, name: BIRDS.name } ),
      } );
    } );

    it( "searches for several taxa and excludes one", async ( ) => {
      setExploreState( { subject: { type: "taxon", taxon: TAXON } } );
      await renderScreen( );

      await actor.press( screen.getByTestId( "INatIconButton.IconicTaxonButton.aves" ) );
      await actor.press( screen.getByTestId( "INatIconButton.IconicTaxonButton.plantae" ) );
      expect( screen.getByText( "Cup Plant" ) ).toBeVisible( );
      expect( screen.getByText( "Birds" ) ).toBeVisible( );
      await actor.press( screen.getAllByText( t( "Include-taxon" ) )[2] );

      await pressSearch( );
      expect( committedSearch( ).subject ).toEqual( { type: "taxon", taxon: TAXON } );
      expect( committedFilters( ).taxonFilters ).toEqual( [
        { taxon: expect.objectContaining( { id: BIRDS.id } ), exclude: false },
        { taxon: expect.objectContaining( { id: PLANTS.id } ), exclude: true },
      ] );
    } );

    it( "deselects an iconic taxon that is tapped again", async ( ) => {
      await renderScreen( );

      await actor.press( screen.getByTestId( "INatIconButton.IconicTaxonButton.aves" ) );
      expect( screen.getByText( "Birds" ) ).toBeVisible( );

      await actor.press( screen.getByTestId( "INatIconButton.IconicTaxonButton.aves" ) );

      expect( screen.queryByText( "Birds" ) ).toBeNull( );

      await pressSearch( );
      expect( committedSearch( ).subject ).toBeNull( );
    } );

    it( "removes a carried unknown subject", async ( ) => {
      setExploreState( { subject: { type: "unknown" } } );
      await renderScreen( );

      await actor.press( screen.getByLabelText( t( "Remove-taxon-filter" ) ) );

      expect( screen.queryByText( t( "Unknown--taxon" ) ) ).toBeNull( );
      expect( screen.getByText( t( "SEARCH-FOR-A-TAXON" ) ) ).toBeVisible( );

      await pressSearch( );
      expect( committedSearch( ).subject ).toBeNull( );
    } );
  } );

  describe( "editing filters", ( ) => {
    it( "commits a quality grade the user checked", async ( ) => {
      await renderScreen( );

      await actor.press( screen.getByText( t( "Casual--quality-grade" ) ) );
      await pressSearch( );

      expect( committedFilters( ) ).toMatchObject( { casual: true } );
    } );

    it( "commits a single-select filter the user chose", async ( ) => {
      await renderScreen( );

      await actor.press( screen.getByText( t( "Sounds" ) ) );
      await pressSearch( );

      expect( committedFilters( ) ).toMatchObject( { media: "SOUNDS" } );
    } );

    it( "includes casual observations when the user filters for captive", async ( ) => {
      await renderScreen( );

      await actor.press( screen.getByText( t( "Captive-Cultivated" ) ) );
      await pressSearch( );

      expect( committedFilters( ) ).toMatchObject( {
        wildStatus: WILD_STATUS.CAPTIVE,
        casual: true,
      } );
    } );

    it( "removes a carried user filter", async ( ) => {
      setExploreState( { filters: { user: USER } } );
      await renderScreen( );

      await actor.press( screen.getByLabelText( t( "Remove-user-filter" ) ) );

      expect( screen.getByText( t( "FILTER-BY-A-USER" ) ) ).toBeVisible( );

      await pressSearch( );
      expect( committedFilters( ) ).toMatchObject( { user: null } );
    } );

    it( "removes a carried project filter", async ( ) => {
      setExploreState( { filters: { project: PROJECT } } );
      await renderScreen( );

      await actor.press( screen.getByLabelText( t( "Remove-project-filter" ) ) );

      expect( screen.getByText( t( "FILTER-BY-A-PROJECT" ) ) ).toBeVisible( );

      await pressSearch( );
      expect( committedFilters( ) ).toMatchObject( { project: null } );
    } );
  } );

  describe( "committing the search", ( ) => {
    it( "shows the current sort and commits a new one", async ( ) => {
      setExploreState( { sortBy: OBSERVATIONS_SORT.DATE_OBSERVED_OLDEST } );
      await renderScreen( );
      expect( screen.getByText( t( "Date-Observed-Oldest" ) ) ).toBeVisible( );

      await actor.press( screen.getByLabelText( t( "Change-observations-sort-order" ) ) );
      await actor.press( await screen.findByText( t( "Most-faved" ) ) );
      await pressSearch( );

      expect( committedSearch( ).sortBy ).toBe( OBSERVATIONS_SORT.MOST_FAVED );
    } );

    it( "commits the unchanged search and returns to the results", async ( ) => {
      setExploreState( {
        subject: { type: "taxon", taxon: TAXON },
        location: { placeMode: EXPLORE_PLACE_MODE.PLACE, place: PLACE },
        sortBy: OBSERVATIONS_SORT.DATE_OBSERVED_OLDEST,
      } );
      await renderScreen( );

      await pressSearch( );

      expect( committedSearch( ) ).toEqual( {
        subject: { type: "taxon", taxon: TAXON },
        location: { placeMode: EXPLORE_PLACE_MODE.PLACE, place: PLACE },
        sortBy: OBSERVATIONS_SORT.DATE_OBSERVED_OLDEST,
        speciesSortBy: initialExploreState.speciesSortBy,
        filters: defaultExploreFilters,
      } );
      // advanced search keeps whichever results tab was showing
      expect( mockDispatch ).not.toHaveBeenCalledWith(
        expect.objectContaining( { type: EXPLORE_ACTION.SET_ACTIVE_TAB } ),
      );
      expect( mockPopTo ).toHaveBeenCalledWith( "ExploreResults" );
    } );

    it( "carries a nearby search through untouched", async ( ) => {
      setExploreState( { location: { placeMode: EXPLORE_PLACE_MODE.NEARBY } } );
      await renderScreen( );

      expect( screen.getByText( t( "Nearby" ) ) ).toBeVisible( );

      await pressSearch( );

      expect( committedSearch( ).location ).toEqual( {
        placeMode: EXPLORE_PLACE_MODE.NEARBY,
      } );
    } );

    it( "carries a map area search through untouched", async ( ) => {
      setExploreState( {
        location: { placeMode: EXPLORE_PLACE_MODE.MAP_AREA, bounds: BOUNDS },
      } );
      await renderScreen( );

      expect( screen.getByText( t( "Map-Area" ) ) ).toBeVisible( );

      await pressSearch( );

      expect( committedSearch( ).location ).toEqual( {
        placeMode: EXPLORE_PLACE_MODE.MAP_AREA,
        bounds: BOUNDS,
      } );
    } );

    it( "commits a carried unobserved subject as a filter that survives the search", async ( ) => {
      setExploreState( { subject: { type: "unobserved", user: CURRENT_USER } } );
      await renderScreen( );

      await pressSearch( );

      expect( committedSearch( ).subject ).toBeNull( );
      expect( committedFilters( ).unobservedByUser.id ).toEqual( CURRENT_USER.id );
    } );
  } );

  describe( "reset", ( ) => {
    it( "restores the default search without committing it", async ( ) => {
      setExploreState( {
        subject: { type: "taxon", taxon: TAXON },
        location: { placeMode: EXPLORE_PLACE_MODE.PLACE, place: PLACE },
        filters: { user: USER },
      } );
      await renderScreen( );

      await actor.press( screen.getByTestId( "AdvancedSearch.back.reset" ) );

      expect( screen.queryByText( "Cup Plant" ) ).toBeNull( );
      expect( screen.queryByText( PLACE.display_name ) ).toBeNull( );
      expect( screen.getByText( t( "Worldwide" ) ) ).toBeVisible( );
      expect( screen.getByText( t( "FILTER-BY-A-USER" ) ) ).toBeVisible( );
      expect( mockDispatch ).not.toHaveBeenCalled( );

      await pressSearch( );

      expect( committedSearch( ) ).toMatchObject( {
        subject: null,
        location: { placeMode: EXPLORE_PLACE_MODE.WORLDWIDE },
        filters: defaultExploreFilters,
      } );
    } );
    it( "returns Explore to the observations map when the reset search runs", async ( ) => {
      zustandStorage.setItem( EXPLORE_LAYOUT_KEY, "grid" );
      setExploreState( { activeTab: SPECIES_TAB } );
      await renderScreen( );

      const resetButton = screen.getByTestId( "AdvancedSearch.back.reset" );
      expect( resetButton ).toBeEnabled( );
      await actor.press( resetButton );
      expect( mockDispatch ).not.toHaveBeenCalled( );
      expect( zustandStorage.getItem( EXPLORE_LAYOUT_KEY ) ).toEqual( "grid" );

      await pressSearch( );

      expect( committedSearch( ).activeTab ).toEqual( OBSERVATIONS_TAB );
      expect( zustandStorage.getItem( EXPLORE_LAYOUT_KEY ) ).toEqual( "map" );
    } );

    it( "replaces the Hotspots view when run from a hotspot's Explore", async ( ) => {
      mockFromHotspot = true;
      setExploreState( {
        subject: { type: "taxon", taxon: TAXON },
        activeTab: SPECIES_TAB,
      } );
      await renderScreen( );

      await actor.press( screen.getByTestId( "AdvancedSearch.back.reset" ) );
      await pressSearch( );

      expect( mockDispatch ).not.toHaveBeenCalled( );
      expect( mockTabStack.dispatch ).toHaveBeenCalledWith( expect.objectContaining( {
        source: "root-explore",
        payload: {
          params: {
            loadSavedSearch: expect.objectContaining( {
              subject: null,
              filters: defaultExploreFilters,
              activeTab: OBSERVATIONS_TAB,
              observationsLayout: "map",
            } ),
          },
        },
      } ) );
      expect( mockTabStack.goBack ).toHaveBeenCalled( );
      expect( mockPopTo ).not.toHaveBeenCalled( );
    } );
  } );

  describe( "searches that cannot run", ( ) => {
    it( "blocks the search when the observed date range ends before it starts", async ( ) => {
      setExploreState( {
        filters: {
          dateObserved: DATE_OBSERVED.DATE_RANGE,
          d1: "2024-03-01",
          d2: "2024-02-01",
        },
      } );
      await renderScreen( );

      expect( screen.getByText( t( "Start-must-be-before-end" ) ) ).toBeVisible( );
      expect( screen.getByTestId( "AdvancedSearch.searchButton" ) ).toBeDisabled( );

      await pressSearch( );
      expect( mockDispatch ).not.toHaveBeenCalled( );
      expect( mockPopTo ).not.toHaveBeenCalled( );
    } );

    it( "turns a date range into a time range over the same days", async ( ) => {
      setExploreState( {
        filters: {
          dateObserved: DATE_OBSERVED.DATE_RANGE,
          d1: "2024-02-01",
          d2: "2024-03-01",
        },
      } );
      await renderScreen( );

      await actor.press( screen.getByLabelText( t( "Date-observed" ) ) );
      await actor.press( screen.getByText( t( "Time-Range" ) ) );
      await actor.press( screen.getByText( t( "CONFIRM" ) ) );
      await pressSearch( );

      expect( committedFilters( ) ).toMatchObject( {
        dateObserved: DATE_OBSERVED.TIME_RANGE,
        d1: "2024-02-01T00:00",
        d2: "2024-03-01T23:59",
      } );
    } );

    it( "blocks the search when months are being filtered but none are checked", async ( ) => {
      setExploreState( {
        filters: { dateObserved: DATE_OBSERVED.MONTHS, months: [] },
      } );
      await renderScreen( );

      expect( screen.getByTestId( "AdvancedSearch.searchButton" ) ).toBeDisabled( );

      await actor.press( screen.getByText( t( "June" ) ) );

      expect( screen.getByTestId( "AdvancedSearch.searchButton" ) ).not.toBeDisabled( );

      await pressSearch( );
      expect( committedFilters( ) ).toMatchObject( { months: [6] } );
    } );

    it( "blocks the search when the saved search it excludes was renamed", async ( ) => {
      setSavedSearches( [{ ...savedSearch( ), name: "Back yard" }] );
      setExploreState( { filters: { excludeSpeciesInSavedSearch: "Backyard" } } );
      await renderScreen( );

      expect( screen.getByTestId( "AdvancedSearch.excludeSavedSearchMissing" ) ).toBeVisible( );
      expect( screen.getByTestId( "AdvancedSearch.searchButton" ) ).toBeDisabled( );

      await actor.press( screen.getByLabelText( t( "Stop-excluding-saved-search" ) ) );

      expect( screen.getByTestId( "AdvancedSearch.searchButton" ) ).not.toBeDisabled( );
      await pressSearch( );
      expect( committedFilters( ) ).toMatchObject( { excludeSpeciesInSavedSearch: null } );
    } );
  } );

  describe( "excluding the species in a saved search", ( ) => {
    it( "commits the saved search by name", async ( ) => {
      setSavedSearches( [{ ...savedSearch( ), name: "Backyard" }] );
      setExploreState( { filters: { excludeSpeciesInSavedSearch: "Backyard" } } );
      await renderScreen( );

      expect( screen.getByText( i18next.t( "Excluding-species-in-saved-search", {
        name: "Backyard",
      } ) ) ).toBeVisible( );
      expect( screen.queryByTestId( "AdvancedSearch.excludeSavedSearchMissing" ) ).toBeNull( );

      await pressSearch( );
      expect( committedFilters( ) ).toMatchObject( { excludeSpeciesInSavedSearch: "Backyard" } );
    } );
  } );
} );
