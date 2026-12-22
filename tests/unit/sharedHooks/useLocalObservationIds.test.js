import { renderHook, waitFor } from "@testing-library/react-native";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useLocalObservationIds, {
  applyObservationIdChanges,
} from "sharedHooks/useLocalObservationIds";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useIsFocused: ( ) => true,
} ) );

// Taxonomic order is off here, but its hook still runs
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
      // For the subject distance and taxonomy hooks, which are off here
      useQuery: ( { type, query } ) => {
        const results = global.mockRealms[mockRealmIdentifier].objects( type );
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

const realm = ( ) => global.mockRealms[mockRealmIdentifier];

const write = ( fn, description ) => safeRealmWrite( realm( ), ( ) => fn( realm( ) ), description );

const createdAt = minute => new Date( Date.UTC( 2026, 0, 1, 0, minute ) );

const createObservations = minutes => write( r => {
  minutes.forEach( minute => {
    r.create( "Observation", {
      uuid: `obs-${minute}`,
      _created_at: createdAt( minute ),
    }, "modified" );
  } );
}, "create observations for useLocalObservationIds" );

// What a full read gives, newest first
const expectedIds = ( ) => realm( ).objects( "Observation" )
  .sorted( "_created_at", true )
  .map( ( { uuid } ) => ( { uuid } ) );

describe( "applyObservationIdChanges", ( ) => {
  const ids = uuids => uuids.map( uuid => ( { uuid } ) );
  const results = uuids => ids( uuids );

  it( "returns the same list when nothing was added or removed", ( ) => {
    const before = ids( ["a", "b"] );
    expect( applyObservationIdChanges( before, results( ["a", "b"] ), {
      insertions: [], deletions: [],
    } ) ).toBe( before );
  } );

  it( "takes deletions from the old list and insertions from the new one", ( ) => {
    // a b c d -> delete b and d, insert x at 0 and y at 2: x a y c
    expect( applyObservationIdChanges(
      ids( ["a", "b", "c", "d"] ),
      results( ["x", "a", "y", "c"] ),
      { insertions: [2, 0], deletions: [1, 3] },
    ) ).toEqual( ids( ["x", "a", "y", "c"] ) );
  } );

  it( "follows a move, which Realm reports as a deletion and an insertion", ( ) => {
    expect( applyObservationIdChanges(
      ids( ["a", "b", "c"] ),
      results( ["c", "a", "b"] ),
      { insertions: [0], deletions: [2] },
    ) ).toEqual( ids( ["c", "a", "b"] ) );
  } );
} );

describe( "useLocalObservationIds", ( ) => {
  beforeEach( ( ) => {
    write( r => r.deleteAll( ), "clear realm for useLocalObservationIds" );
  } );

  it( "lists observations newest first", ( ) => {
    createObservations( [1, 3, 2] );
    const { result } = renderHook( ( ) => useLocalObservationIds( ) );
    expect( result.current.map( ( { uuid } ) => uuid ) ).toEqual( ["obs-3", "obs-2", "obs-1"] );
  } );

  it( "stays in step as observations are added and deleted in the middle", async ( ) => {
    createObservations( [10, 20, 30, 40] );
    const { result } = renderHook( ( ) => useLocalObservationIds( ) );

    // Wait for the listener to be in place before writing
    await waitFor( ( ) => expect( result.current ).toEqual( expectedIds( ) ) );
    createObservations( [25, 50, 5] );
    await waitFor( ( ) => expect( result.current ).toEqual( expectedIds( ) ) );
    expect( result.current ).toHaveLength( 7 );
    const obs40 = result.current.find( ( { uuid } ) => uuid === "obs-40" );

    write( r => {
      r.delete( r.objectForPrimaryKey( "Observation", "obs-20" ) );
      r.delete( r.objectForPrimaryKey( "Observation", "obs-50" ) );
    }, "delete observations for useLocalObservationIds" );
    await waitFor( ( ) => expect( result.current ).toEqual( expectedIds( ) ) );
    expect( result.current.map( ( { uuid } ) => uuid ) )
      .toEqual( ["obs-40", "obs-30", "obs-25", "obs-10", "obs-5"] );
    // Updated from the change set, not read again
    expect( result.current[0] ).toBe( obs40 );
  } );

  it( "keeps the same list when an unrelated field changes", async ( ) => {
    createObservations( [1, 2] );
    const { result } = renderHook( ( ) => useLocalObservationIds( ) );
    await waitFor( ( ) => expect( result.current ).toEqual( expectedIds( ) ) );
    const before = result.current;

    write( r => {
      r.objectForPrimaryKey( "Observation", "obs-1" ).description = "changed";
    }, "modify an observation for useLocalObservationIds" );
    createObservations( [3] );
    await waitFor( ( ) => expect( result.current ).toHaveLength( 3 ) );

    // The uuids already listed are the same objects, not re-read copies
    expect( result.current[1] ).toBe( before[0] );
    expect( result.current[2] ).toBe( before[1] );
  } );

  it( "starts from the same list when shown again, with changes made in between", async ( ) => {
    createObservations( [1, 2] );
    const view = renderHook( ( ) => useLocalObservationIds( ) );
    // Added while shown, so the listener is known to be in place
    createObservations( [3] );
    await waitFor( ( ) => expect( view.result.current ).toHaveLength( 3 ) );
    const before = view.result.current;
    view.unmount( );

    const { result: shownAgain, unmount } = renderHook( ( ) => useLocalObservationIds( ) );
    expect( shownAgain.current ).toBe( before );
    unmount( );

    // Whether or not Realm has reported it yet
    createObservations( [4] );
    const { result } = renderHook( ( ) => useLocalObservationIds( ) );
    expect( result.current ).toEqual( expectedIds( ) );
    createObservations( [5] );
    await waitFor( ( ) => expect( result.current ).toEqual( expectedIds( ) ) );
  } );
} );
