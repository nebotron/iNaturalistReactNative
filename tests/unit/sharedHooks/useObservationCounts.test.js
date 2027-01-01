import { createRealmContext } from "@realm/react";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useObservationCounts from "sharedHooks/useObservationCounts";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useIsFocused: ( ) => true,
} ) );

// UNIQUE REALM SETUP
const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
// The real useQuery, whose results are wrapped in a proxy
const mockContext = {};
jest.mock( "providers/contexts", ( ) => ( {
  __esModule: true,
  RealmContext: { useQuery: ( ...args ) => mockContext.useQuery( ...args ) },
} ) );
beforeAll( async ( ) => {
  await uniqueRealmBeforeAll( );
  Object.assign( mockContext, createRealmContext( global.mockRealms[mockRealmIdentifier] ) );
} );
afterAll( uniqueRealmAfterAll );
// /UNIQUE REALM SETUP

const write = fn => {
  const realm = global.mockRealms[mockRealmIdentifier];
  safeRealmWrite( realm, ( ) => fn( realm ), "useObservationCounts test" );
};

it( "counts un-uploaded observations, and again when one uploads", async ( ) => {
  const updated = new Date( "2026-01-01" );
  const synced = new Date( "2026-01-02" );
  write( realm => {
    realm.create( "Observation", { uuid: "uploaded", _updated_at: updated, _synced_at: synced } );
    realm.create( "Observation", { uuid: "bare" } );
    realm.create( "Observation", {
      uuid: "with-taxon",
      taxon: { id: 1, name: "Aves" },
      latitude: 1,
      longitude: 1,
      observed_on_string: "2026-01-01",
    } );
  } );
  const { result } = renderHook( ( ) => useObservationCounts( ), {
    wrapper: mockContext.RealmProvider,
  } );
  expect( result.current ).toMatchObject( {
    numUnuploadedObservations: 2,
    numObsMissingLocationOrDate: 1,
    numUnuploadedObsNoTaxon: 1,
  } );

  act( ( ) => write( realm => {
    const observation = realm.objectForPrimaryKey( "Observation", "bare" );
    observation._updated_at = updated;
    observation._synced_at = synced;
  } ) );
  await waitFor( ( ) => expect( result.current ).toMatchObject( {
    numUnuploadedObservations: 1,
    numObsMissingLocationOrDate: 0,
    numUnuploadedObsNoTaxon: 0,
  } ) );
} );
