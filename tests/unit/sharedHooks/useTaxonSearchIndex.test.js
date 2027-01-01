import { act, renderHook, waitFor } from "@testing-library/react-native";
import Taxon from "realmModels/Taxon";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useTaxonSearch from "sharedHooks/useTaxonSearch";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

jest.mock( "sharedHooks/useIconicTaxa", ( ) => ( { __esModule: true, default: ( ) => [] } ) );
jest.mock( "api/taxa", ( ) => ( { __esModule: true, searchTaxa: jest.fn( async ( ) => [] ) } ) );

// UNIQUE REALM SETUP
const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
jest.mock( "providers/contexts", ( ) => ( {
  __esModule: true,
  RealmContext: { useRealm: ( ) => global.mockRealms[mockRealmIdentifier] },
} ) );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );
// /UNIQUE REALM SETUP

const getRealm = ( ) => global.mockRealms[mockRealmIdentifier];

// Resolves once Realm has told its listeners about the write
const write = async fn => {
  const realm = getRealm( );
  await act( async ( ) => {
    const taxa = realm.objects( "Taxon" );
    let notified = ( ) => undefined;
    const heard = new Promise( resolve => { notified = resolve; } );
    const listener = ( _taxa, changes ) => {
      const { deletions, insertions, newModifications } = changes;
      if ( deletions.length + insertions.length + newModifications.length > 0 ) notified( );
    };
    taxa.addListener( listener );
    await new Promise( resolve => { setTimeout( resolve, 50 ); } );
    safeRealmWrite( realm, ( ) => fn( realm ), "useTaxonSearchIndex test" );
    await heard;
    await new Promise( resolve => { setTimeout( resolve, 50 ); } );
    taxa.removeListener( listener );
  } );
};

const save = ( id, name ) => realm => realm.create( "Taxon", { id, name }, "modified" );

const search = async ( query, expected ) => {
  const { result, unmount } = renderHook( ( ) => useTaxonSearch( query ) );
  await waitFor( ( ) => expect(
    result.current.taxa.map( ( { name } ) => name ),
  ).toEqual( expected ) );
  unmount( );
};

// What a full read of the collection finds
const inRealm = text => [...getRealm( ).objects( "Taxon" )]
  .map( ( { name } ) => name )
  .filter( name => name.startsWith( text ) );

it( "updates only the species that were saved, in the order a rebuild gives", async ( ) => {
  await write( realm => {
    for ( let id = 1; id <= 40; id += 1 ) save( id * 7919, `Avis ${id}` )( realm );
  } );
  await search( "avis", inRealm( "Avis" ) );
  const compile = jest.spyOn( Taxon, "compileSearchableName" );

  await write( realm => {
    [3, 500, 90001, 123456].forEach( id => save( id, `Avis new${id}` )( realm ) );
    save( 7919, "Corvus corax" )( realm );
  } );
  expect( compile ).toHaveBeenCalledTimes( 5 );
  expect( inRealm( "Avis" ) ).toHaveLength( 43 );
  compile.mockClear( );
  await search( "corvus", ["Corvus corax"] );
  // Ranking the one result, not reading all 44 again
  expect( compile.mock.calls.length ).toBeLessThan( 10 );
  await search( "avis", inRealm( "Avis" ) );

  // Deleting starts the list over
  await write( realm => realm.delete( realm.objectForPrimaryKey( "Taxon", 7919 * 2 ) ) );
  expect( inRealm( "Avis" ) ).toHaveLength( 42 );
  await search( "avis", inRealm( "Avis" ) );
  compile.mockRestore( );
} );
