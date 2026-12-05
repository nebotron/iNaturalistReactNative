import { renderHook, waitFor } from "@testing-library/react-native";
import useMyObservationsQuery from "components/MyObservations/hooks/useMyObservationsQuery";
import useServerOrderedObservations
  from "components/MyObservations/hooks/useServerOrderedObservations";
import { useMyObservations } from "providers/MyObservationsContext";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useCurrentUser from "sharedHooks/useCurrentUser";
import useNonAuthenticatedQuery from "sharedHooks/useQuery";
import factory from "tests/factory";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

// The local observation list is only worked out while its screen is in sight
jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useIsFocused: ( ) => true,
} ) );

jest.mock( "components/MyObservations/hooks/useServerOrderedObservations", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

jest.mock( "providers/MyObservationsContext", ( ) => ( {
  __esModule: true,
  useMyObservations: jest.fn( ),
} ) );

jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

// No model taxonomy file on the test device
jest.mock( "sharedHelpers/offlineTaxonomy", ( ) => ( {
  loadTaxonomyCache: jest.fn( ( ) => Promise.reject( new Error( "no taxonomy file" ) ) ),
} ) );

jest.mock( "sharedHooks/useQuery", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => ( { data: undefined } ) ),
} ) );

// UNIQUE REALM SETUP
const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
jest.mock( "providers/contexts", ( ) => {
  const originalModule = jest.requireActual( "providers/contexts" );
  return {
    __esModule: true,
    ...originalModule,
    RealmContext: {
      ...originalModule.RealmContext,
      useRealm: ( ) => global.mockRealms[mockRealmIdentifier],
      useQuery: ( { type, query } ) => {
        const realm = global.mockRealms[mockRealmIdentifier];
        const results = realm.objects( type );
        return query
          ? query( results )
          : results;
      },
    },
  };
} );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );
// /UNIQUE REALM SETUP

const createObservation = observation => {
  const realm = global.mockRealms[mockRealmIdentifier];
  safeRealmWrite( realm, ( ) => {
    realm.create( "Observation", observation, "modified" );
  }, "create test observation for useMyObservationsQuery" );
};

const defaultServerResult = {
  observationIds: [],
  isLoading: false,
  isFetchingNextPage: false,
  error: null,
  totalResults: undefined,
  fetchNextPage: jest.fn( ),
  refetch: jest.fn( ),
};

const mockUser = factory( "LocalUser" );

beforeEach( ( ) => {
  // clear leftover state from previous test
  const realm = global.mockRealms[mockRealmIdentifier];
  safeRealmWrite( realm, ( ) => {
    realm.deleteAll( );
  }, "clear realm before each useMyObservationsQuery test" );
  useServerOrderedObservations.mockReturnValue( defaultServerResult );
  useCurrentUser.mockReturnValue( mockUser );
} );

afterEach( ( ) => {
  jest.clearAllMocks( );
} );

describe( "useMyObservationsQuery", ( ) => {
  it( "uses the local Realm manifest for the default sort, ignoring server results "
    + "and suppressing server loading/error/refetch since that query is disabled", ( ) => {
    useMyObservations.mockReturnValue( {
      state: { observationsSort: OBSERVATIONS_SORT.DATE_UPLOADED_NEWEST },
    } );
    const serverRefetch = jest.fn( );
    const serverFetchNextPage = jest.fn( );
    useServerOrderedObservations.mockReturnValue( {
      observationIds: [{ uuid: "should-be-ignored-in-default-sort" }],
      isLoading: true,
      isFetchingNextPage: true,
      error: new Error( "should be suppressed for default sort" ),
      totalResults: 99,
      refetch: serverRefetch,
      fetchNextPage: serverFetchNextPage,
    } );
    const localObs = factory( "LocalObservation", { needs_sync: false } );
    createObservation( localObs );

    const { result } = renderHook( ( ) => useMyObservationsQuery( ) );

    expect( result.current.observationIds ).toEqual( [{ uuid: localObs.uuid }] );
    expect( result.current.isServerAuthoritative ).toEqual( false );
    expect( result.current.isLoading ).toEqual( false );
    expect( result.current.isFetchingNextPage ).toEqual( false );
    expect( result.current.error ).toBeNull( );
    expect( result.current.totalResults ).toBeUndefined( );
    expect( result.current.refetch ).not.toBe( serverRefetch );
    expect( result.current.fetchNextPage ).not.toBe( serverFetchNextPage );
    expect( useServerOrderedObservations ).toHaveBeenCalledWith(
      expect.objectContaining( { enabled: false } ),
    );
  } );

  it( "prepends unsynced local observations ahead of server results for non-default sort", ( ) => {
    useMyObservations.mockReturnValue( {
      state: { observationsSort: OBSERVATIONS_SORT.MOST_FAVED },
    } );
    const serverObs = { uuid: factory( "LocalObservation" ).uuid };
    const serverFetchNextPage = jest.fn( );
    useServerOrderedObservations.mockReturnValue( {
      ...defaultServerResult,
      observationIds: [serverObs],
      isFetchingNextPage: true,
      totalResults: 7,
      fetchNextPage: serverFetchNextPage,
    } );
    const unsyncedObs = factory( "LocalObservation", { needs_sync: true } );
    createObservation( unsyncedObs );

    const { result } = renderHook( ( ) => useMyObservationsQuery( ) );

    expect( result.current.observationIds ).toEqual( [
      { uuid: unsyncedObs.uuid },
      serverObs,
    ] );
    expect( result.current.isServerAuthoritative ).toEqual( true );
    expect( result.current.isFetchingNextPage ).toEqual( true );
    expect( result.current.totalResults ).toEqual( 7 );
    expect( result.current.fetchNextPage ).toBe( serverFetchNextPage );
    expect( useServerOrderedObservations ).toHaveBeenCalledWith(
      expect.objectContaining( { enabled: true } ),
    );
  } );

  it( "places unsynced observations among server results by observed date", ( ) => {
    useMyObservations.mockReturnValue( {
      state: { observationsSort: OBSERVATIONS_SORT.DATE_OBSERVED_NEWEST },
    } );
    const may = factory( "LocalObservation", {
      needs_sync: false,
      time_observed_at: "2026-05-01T12:00:00+00:00",
    } );
    const march = factory( "LocalObservation", {
      needs_sync: false,
      time_observed_at: "2026-03-01T12:00:00+00:00",
    } );
    const unsyncedApril = factory( "LocalObservation", {
      needs_sync: true,
      time_observed_at: null,
      observed_on_string: "2026-04-01T12:00:00",
    } );
    const unsyncedJanuary = factory( "LocalObservation", {
      needs_sync: true,
      time_observed_at: null,
      observed_on_string: "2026-01-01T12:00:00",
    } );
    [may, march, unsyncedApril, unsyncedJanuary].forEach( createObservation );
    useServerOrderedObservations.mockReturnValue( {
      ...defaultServerResult,
      observationIds: [{ uuid: may.uuid }, { uuid: march.uuid }],
      hasNextPage: false,
    } );

    const { result } = renderHook( ( ) => useMyObservationsQuery( ) );

    expect( result.current.observationIds ).toEqual( [
      { uuid: may.uuid },
      { uuid: unsyncedApril.uuid },
      { uuid: march.uuid },
      { uuid: unsyncedJanuary.uuid },
    ] );
  } );

  it( "dedupes an observation that is both unsynced locally and present in server results", ( ) => {
    useMyObservations.mockReturnValue( {
      state: { observationsSort: OBSERVATIONS_SORT.MOST_FAVED },
    } );
    const unsyncedObs = factory( "LocalObservation", { needs_sync: true } );
    const otherServerObs = { uuid: factory( "LocalObservation" ).uuid };
    useServerOrderedObservations.mockReturnValue( {
      ...defaultServerResult,
      observationIds: [{ uuid: unsyncedObs.uuid }, otherServerObs],
    } );
    createObservation( unsyncedObs );

    const { result } = renderHook( ( ) => useMyObservationsQuery( ) );

    expect( result.current.observationIds ).toEqual( [
      { uuid: unsyncedObs.uuid },
      otherServerObs,
    ] );
  } );

  it( "is server authoritative for an active taxon search even under the default sort", ( ) => {
    const searchedTaxon = { id: 121323, name: "Reptilia" };
    useMyObservations.mockReturnValue( {
      state: {
        observationsSort: OBSERVATIONS_SORT.DATE_UPLOADED_NEWEST,
        searchedTaxon,
      },
    } );
    const serverObs = { uuid: factory( "LocalObservation" ).uuid };
    useServerOrderedObservations.mockReturnValue( {
      ...defaultServerResult,
      observationIds: [serverObs],
      totalResults: 6,
    } );

    const { result } = renderHook( ( ) => useMyObservationsQuery( ) );

    expect( result.current.isServerAuthoritative ).toEqual( true );
    expect( result.current.observationIds ).toEqual( [serverObs] );
    expect( result.current.totalResults ).toEqual( 6 );
    expect( useServerOrderedObservations ).toHaveBeenCalledWith(
      expect.objectContaining( { enabled: true, taxonId: searchedTaxon.id } ),
    );
  } );

  it( "ignores an active taxon search when there is no current user", ( ) => {
    useCurrentUser.mockReturnValue( null );
    const searchedTaxon = { id: 121323, name: "Reptilia" };
    useMyObservations.mockReturnValue( {
      state: {
        observationsSort: OBSERVATIONS_SORT.DATE_UPLOADED_NEWEST,
        searchedTaxon,
      },
    } );
    useServerOrderedObservations.mockReturnValue( {
      ...defaultServerResult,
      observationIds: [{ uuid: "should-be-ignored-when-logged-out" }],
      totalResults: 6,
    } );
    const localObs = factory( "LocalObservation", { needs_sync: false } );
    createObservation( localObs );

    const { result } = renderHook( ( ) => useMyObservationsQuery( ) );

    expect( result.current.isServerAuthoritative ).toEqual( false );
    expect( result.current.observationIds ).toEqual( [{ uuid: localObs.uuid }] );
    expect( result.current.totalResults ).toBeUndefined( );
    expect( useServerOrderedObservations ).toHaveBeenCalledWith(
      expect.objectContaining( { enabled: false } ),
    );
  } );

  it( "applies the selected sort to local observations when there is no current user", ( ) => {
    useCurrentUser.mockReturnValue( null );
    useMyObservations.mockReturnValue( {
      state: { observationsSort: OBSERVATIONS_SORT.DATE_OBSERVED_OLDEST },
    } );
    useServerOrderedObservations.mockReturnValue( {
      ...defaultServerResult,
      observationIds: [{ uuid: "should-be-ignored-when-logged-out" }],
    } );
    const olderObs = factory( "LocalObservation", { observed_on_string: "2020-01-01T00:00:00" } );
    const newerObs = factory( "LocalObservation", { observed_on_string: "2022-06-15T00:00:00" } );
    // create newer-first so a passing test can't be explained by insertion order
    createObservation( newerObs );
    createObservation( olderObs );

    const { result } = renderHook( ( ) => useMyObservationsQuery( ) );

    expect( result.current.observationIds ).toEqual( [
      { uuid: olderObs.uuid },
      { uuid: newerObs.uuid },
    ] );
    expect( result.current.isServerAuthoritative ).toEqual( false );
    expect( useServerOrderedObservations ).toHaveBeenCalledWith(
      expect.objectContaining( { enabled: false } ),
    );
  } );

  it( "sorts local observations taxonomically when logged in, since the API can't", async ( ) => {
    useMyObservations.mockReturnValue( {
      state: { observationsSort: OBSERVATIONS_SORT.TAXONOMY },
    } );
    // Castanea isn't in Realm, so its name comes from the API
    useNonAuthenticatedQuery.mockImplementation( ( _key, _fn, { enabled } ) => ( {
      data: enabled
        ? new Map( [[200, "Castanea"]] )
        : undefined,
    } ) );
    const realm = global.mockRealms[mockRealmIdentifier];
    safeRealmWrite( realm, ( ) => {
      realm.create( "Taxon", {
        ...factory( "LocalTaxon", {
          id: 100, name: "Quercus", rank: "genus", rank_level: 20,
        } ),
        ancestor_ids: [1],
      }, "modified" );
    }, "create ancestor taxon for useMyObservationsQuery" );
    // ancestor_ids set afterwards, because the factory appends overrides to its default ones
    const taxonObs = ( id, name, ancestorIds ) => factory( "LocalObservation", {
      needs_sync: false,
      taxon: { ...factory( "LocalTaxon", { id, name } ), ancestor_ids: ancestorIds },
    } );
    const quercusRubra = taxonObs( 101, "Quercus rubra", [1, 100] );
    const quercusAlba = taxonObs( 102, "Quercus alba", [1, 100] );
    const castaneaDentata = taxonObs( 201, "Castanea dentata", [1, 200] );
    const unknown = factory( "LocalObservation", { needs_sync: false, taxon: null } );
    [quercusRubra, unknown, castaneaDentata, quercusAlba].forEach( createObservation );

    const { result } = renderHook( ( ) => useMyObservationsQuery( ) );

    await waitFor( ( ) => {
      expect( result.current.observationIds ).toEqual( [
        { uuid: castaneaDentata.uuid },
        { uuid: quercusAlba.uuid },
        { uuid: quercusRubra.uuid },
        { uuid: unknown.uuid },
      ] );
    } );
    expect( result.current.isServerAuthoritative ).toEqual( false );
    expect( useServerOrderedObservations ).toHaveBeenCalledWith(
      expect.objectContaining( { enabled: false } ),
    );
    expect( useNonAuthenticatedQuery ).toHaveBeenLastCalledWith(
      ["fetchTaxaNames", "1,200"],
      expect.any( Function ),
      expect.objectContaining( { enabled: true } ),
    );
  } );

  it( "limits taxonomic order to the searched taxon and its descendants", async ( ) => {
    useMyObservations.mockReturnValue( {
      state: {
        observationsSort: OBSERVATIONS_SORT.TAXONOMY,
        searchedTaxon: { id: 100, name: "Quercus" },
      },
    } );
    const taxonObs = ( id, ancestorIds ) => factory( "LocalObservation", {
      needs_sync: false,
      taxon: { ...factory( "LocalTaxon", { id } ), ancestor_ids: ancestorIds },
    } );
    const genus = taxonObs( 100, [1] );
    const species = taxonObs( 101, [1, 100] );
    const otherGenus = taxonObs( 201, [1, 200] );
    [genus, species, otherGenus].forEach( createObservation );

    const { result } = renderHook( ( ) => useMyObservationsQuery( ) );

    await waitFor( ( ) => {
      expect( result.current.observationIds ).toEqual( [
        { uuid: genus.uuid },
        { uuid: species.uuid },
      ] );
    } );
    expect( result.current.isServerAuthoritative ).toEqual( false );
  } );
} );
