import { AppState } from "react-native";
import { MMKV } from "react-native-mmkv";
import { flushFirebaseWrites, queueFirebaseWrite } from "sharedHelpers/firebaseBatch";

jest.mock( "react-native-config", ( ) => ( { CROP_LOG_FIREBASE_URL: "https://log.example" } ) );

declare global {
  // eslint-disable-next-line vars-on-top, no-var
  var mockMmkvStores: Map<string, Map<string, string>> | undefined;
}

// Instances with the same id share what's stored, as on a phone
jest.mock( "react-native-mmkv", ( ) => {
  global.mockMmkvStores ??= new Map( );
  const stores = global.mockMmkvStores;
  const open = ( id: string ) => {
    if ( !stores.has( id ) ) stores.set( id, new Map( ) );
    return stores.get( id ) as Map<string, string>;
  };
  return {
    MMKV: function MMKV( { id }: { id: string } ) {
      const store = open( id );
      return {
        set: ( key: string, value: string ) => store.set( key, value ),
        getString: ( key: string ) => store.get( key ),
        delete: ( key: string ) => store.delete( key ),
        getAllKeys: ( ) => [...store.keys( )],
      };
    },
  };
} );

const mockFetch = jest.fn( );
const respond = ( status: number ) => async ( ) => ( { ok: status < 300, status } );
const sent = ( ) => mockFetch.mock.calls.map(
  ( [url, { body }] ) => [url.replace( "https://log.example/", "" ), JSON.parse( body )],
);
const stored = ( ) => new MMKV( { id: "firebase-batch-pending" } ).getAllKeys( );

describe( "firebaseBatch", ( ) => {
  beforeEach( async ( ) => {
    global.fetch = mockFetch;
    mockFetch.mockReset( ).mockImplementation( respond( 200 ) );
    await flushFirebaseWrites( );
    mockFetch.mockClear( );
  } );

  it( "sends what every log queued as one request per path", async ( ) => {
    queueFirebaseWrite( "app_log", "a", { message: "one" } );
    queueFirebaseWrite( "app_log", "b", { message: "two" } );
    queueFirebaseWrite( "crop_log", "photo", { x: 1 } );
    queueFirebaseWrite( "crop_log", "removed", null );
    expect( mockFetch ).not.toHaveBeenCalled( );

    await flushFirebaseWrites( );

    expect( sent( ) ).toEqual( [
      ["app_log.json", { a: { message: "one" }, b: { message: "two" } }],
      ["crop_log.json", { photo: { x: 1 }, removed: null }],
    ] );
  } );

  it( "sends only the last value written to a key", async ( ) => {
    queueFirebaseWrite( "crop_log", "photo", { x: 1 } );
    queueFirebaseWrite( "crop_log", "photo", { x: 2 } );
    await flushFirebaseWrites( );
    expect( sent( ) ).toEqual( [["crop_log.json", { photo: { x: 2 } }]] );
  } );

  it( "sends something urgent at once, with whatever is queued, and retries it", async ( ) => {
    mockFetch.mockImplementationOnce( async ( ) => { throw new Error( "offline" ); } );
    queueFirebaseWrite( "app_log", "a", { message: "before" } );
    queueFirebaseWrite( "app_log", "b", { message: "error" }, { urgent: true } );
    await flushFirebaseWrites( );
    expect( sent( ) ).toHaveLength( 2 );
    expect( Object.keys( sent( )[1][1] ) ).toEqual( ["a", "b"] );
  } );

  it( "sends a full batch without waiting", async ( ) => {
    for ( let i = 0; i < 50; i += 1 ) queueFirebaseWrite( "app_log", `k${i}`, i );
    await Promise.resolve( );
    expect( mockFetch ).toHaveBeenCalledTimes( 1 );
    await flushFirebaseWrites( );
  } );

  it( "still sends the rest when the database refuses one", async ( ) => {
    mockFetch.mockImplementation( async ( _url, { body } ) => ( body.includes( "bad" )
      ? { ok: false, status: 400 }
      : { ok: true, status: 200 } ) );
    const onSent = jest.fn( );
    ["a", "bad", "c", "d"].forEach( key => queueFirebaseWrite( "crop_log", key, 1, {
      onSent: ( ) => onSent( key ),
    } ) );
    await flushFirebaseWrites( );
    expect( onSent.mock.calls.flat( ) ).toEqual( ["a", "c", "d"] );
  } );

  it( "keeps a write on disk until it's sent, unless its caller keeps it", async ( ) => {
    queueFirebaseWrite( "app_log", "a", { message: "one" } );
    queueFirebaseWrite( "crop_log", "photo", { x: 1 }, { persist: false } );
    expect( stored( ) ).toEqual( ["app_log/a"] );
    await flushFirebaseWrites( );
    expect( stored( ) ).toEqual( [] );
  } );

  it( "sends what the last launch left, on backgrounding what's queued", async ( ) => {
    new MMKV( { id: "app-log-pending" } ).set( "old", JSON.stringify( { message: "old" } ) );
    new MMKV( { id: "firebase-batch-pending" } ).set( "app_log/left", JSON.stringify( 1 ) );
    const listen = jest.spyOn( AppState, "addEventListener" );
    let relaunched: { queueFirebaseWrite: typeof queueFirebaseWrite } | undefined;
    jest.isolateModules( ( ) => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      relaunched = require( "sharedHelpers/firebaseBatch" );
    } );
    await new Promise( resolve => { setTimeout( resolve, 10 ); } );
    expect( sent( ) ).toEqual( [["app_log.json", { left: 1, old: { message: "old" } }]] );
    expect( stored( ) ).toEqual( [] );

    relaunched?.queueFirebaseWrite( "app_log", "now", 2 );
    const { calls } = listen.mock;
    calls[calls.length - 1]?.[1]( "background" );
    await new Promise( resolve => { setTimeout( resolve, 10 ); } );
    expect( sent( )[1] ).toEqual( ["app_log.json", { now: 2 }] );
  } );
} );
