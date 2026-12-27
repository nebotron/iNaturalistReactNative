import { waitFor } from "@testing-library/react-native";
import inatjs from "inaturalistjs";
import useSharedRanks from "sharedHooks/useSharedRanks";
import { makeResponse } from "tests/factory";
import { renderHookInApp } from "tests/helpers/render";

jest.mock( "sharedHelpers/offlineTaxonomy", ( ) => ( {
  loadTaxonomyCache: jest.fn( async ( ) => new Map( [[1, { id: 1, rank_level: 70 }]] ) ),
} ) );

it( "finds shared ranks, requesting only what the device doesn't know", async ( ) => {
  inatjs.taxa.fetch.mockResolvedValue( makeResponse( [{ id: 2, rank_level: 20 }] ) );
  const { result } = renderHookInApp( ( ) => useSharedRanks(
    { id: 10, ancestor_ids: [1, 2] },
    [
      { id: 11, ancestor_ids: [1, 2] },
      { id: 12, ancestor_ids: [1, 3] },
      { id: 13 },
    ],
  ) );
  await waitFor( ( ) => expect( [...result.current] ).toEqual( [
    [11, "genus"],
    [12, "kingdom"],
  ] ) );
  const requestedIds = inatjs.taxa.fetch.mock.calls.map( ( [ids] ) => ids );
  expect( requestedIds ).toContainEqual( [2] );
} );
