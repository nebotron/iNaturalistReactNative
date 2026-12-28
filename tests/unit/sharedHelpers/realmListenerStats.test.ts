import type Realm from "realm";
import {
  realmListenerCount,
  realmListenersByType,
  startRealmListenerStats,
} from "sharedHelpers/realmListenerStats";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";

describe( "realmListenerStats", ( ) => {
  it( "counts the queries and objects listened to, by type", ( ) => {
    const { realm } = global as unknown as { realm: Realm };
    safeRealmWrite( realm, ( ) => {
      realm.create( "Taxon", { id: 77, name: "Aves" }, "modified" as never );
    }, "realmListenerStats test" );
    startRealmListenerStats( );
    const before = realmListenerCount( );
    const taxa = realm.objects( "Taxon" );
    const named = realm.objects( "Taxon" ).filtered( "name == 'Aves'" );
    const taxon = taxa[0];
    const first = jest.fn( );
    const second = jest.fn( );

    taxa.addListener( first );
    taxa.addListener( second );
    named.addListener( first, ["name"] );
    taxon.addListener( first );
    expect( realmListenerCount( ) ).toBe( before + 3 );
    expect( realmListenersByType( ) ).toEqual( expect.objectContaining( {
      Taxon: 2, "Taxon, any change": 1, "Taxon, one": 1,
    } ) );

    taxa.removeListener( first );
    expect( realmListenerCount( ) ).toBe( before + 3 );
    taxa.removeListener( second );
    named.removeAllListeners( );
    taxon.removeListener( first );
    expect( realmListenerCount( ) ).toBe( before );
  } );
} );
