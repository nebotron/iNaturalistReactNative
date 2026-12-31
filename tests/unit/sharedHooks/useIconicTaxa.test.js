import { renderHook } from "@testing-library/react-native";
import useIconicTaxa from "sharedHooks/useIconicTaxa";
import factory from "tests/factory";

let mockIconicTaxa;
jest.mock( "sharedHooks", ( ) => ( {
  useAuthenticatedQuery: ( ) => ( { data: mockIconicTaxa } ),
} ) );
jest.mock( "providers/contexts", ( ) => ( {
  RealmContext: {
    useRealm: ( ) => global.realm,
    useQuery: ( ) => [],
  },
} ) );

const writesFor = taxa => {
  mockIconicTaxa = taxa;
  const beginTransaction = jest.spyOn( global.realm, "beginTransaction" );
  renderHook( ( ) => useIconicTaxa( { reload: true } ) );
  const writes = beginTransaction.mock.calls.length;
  beginTransaction.mockRestore( );
  return writes;
};

const makeTaxon = ( ) => factory( "RemoteTaxon", { ancestor_ids: [1, 2] } );
const saved = id => global.realm.objectForPrimaryKey( "Taxon", id );

describe( "useIconicTaxa", ( ) => {
  it( "saves iconic taxa once, and writes nothing while they stay the same", ( ) => {
    const taxa = [makeTaxon( ), makeTaxon( )];
    expect( writesFor( taxa ) ).toBe( 1 );
    expect( taxa.every( ( { id } ) => saved( id ).isIconic ) ).toBe( true );
    expect( writesFor( JSON.parse( JSON.stringify( taxa ) ) ) ).toBe( 0 );
  } );

  it( "saves one that changed", ( ) => {
    const taxon = makeTaxon( );
    writesFor( [taxon] );
    expect( writesFor( [{ ...taxon, name: "Changed" }] ) ).toBe( 1 );
    expect( saved( taxon.id ).name ).toBe( "Changed" );
  } );
} );
