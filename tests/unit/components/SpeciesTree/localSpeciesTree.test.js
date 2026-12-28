import localSpeciesTree from "components/SpeciesTree/localSpeciesTree";
import { UpdateMode } from "realm";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import factory from "tests/factory";
import faker from "tests/helpers/faker";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );

jest.mock( "sharedHelpers/offlineTaxonomy", ( ) => ( {
  loadTaxonomyCache: jest.fn( async ( ) => new Map( [
    [1, {
      id: 1, name: "Animalia", rank: "kingdom", rank_level: 70,
    }],
  ] ) ),
} ) );

const hawk = {
  id: 5212,
  name: "Buteo jamaicensis",
  rank: "species",
  rank_level: 10,
  // Neither the taxonomy file nor Realm knows 999
  ancestor_ids: [1, 999, 5212],
};

const saveObservations = observations => {
  const realm = global.mockRealms[mockRealmIdentifier];
  safeRealmWrite( realm, ( ) => {
    observations.forEach( observation => realm.create(
      "Observation",
      factory( "LocalObservation", { uuid: faker.string.uuid( ), ...observation } ),
      UpdateMode.Modified,
    ) );
  }, "save observations for localSpeciesTree test" );
  return realm;
};

it( "builds the tree from saved observations, skipping deleted ones", async ( ) => {
  const realm = saveObservations( [
    { taxon: hawk },
    { taxon: hawk },
    { taxon: null },
    {
      taxon: {
        ...hawk, id: 7, name: "Deleted only", ancestor_ids: [1],
      },
      _deleted_at: new Date( ),
      _pending_deletion: true,
    },
  ] );
  expect( await localSpeciesTree( realm ) ).toEqual( [
    expect.objectContaining( { id: 1, name: "Animalia", parent_id: null } ),
    expect.objectContaining( { id: 5212, parent_id: 1, direct_obs_count: 2 } ),
  ] );
} );
