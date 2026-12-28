import Realm from "realm";

// The live queries and objects something is listening to. Realm brings each up
// to date around every commit, and waiting for that is the likely cause of the
// time commits spend in beginTransaction: 100 of 182 s of write time (Dec
// 23-25). realm_write_summary reports these counts beside it.
type Callback = ( ...args: never[] ) => unknown;
interface Listenable {
  addListener: ( callback: Callback, keyPaths?: unknown ) => unknown;
  removeListener: ( callback: Callback ) => unknown;
  removeAllListeners: ( ) => unknown;
}
interface Listeners { collection: boolean; keyPathsByCallback: Map<Callback, boolean> }

const listening = new Map<object, Listeners>( );

const UNNAMED = "unknown";
// What a collection holds. Realm doesn't say for a query, only its elements do.
const typeOf = ( target: object, collection: boolean ): string => {
  try {
    const object = ( collection
      ? ( target as ArrayLike<object> )[0]
      : target ) as { objectSchema?: ( ) => { name: string } } | undefined;
    return object?.objectSchema?.( ).name ?? UNNAMED;
  } catch {
    // Deleted, or its realm was closed
    return UNNAMED;
  }
};

const countListeners = ( prototype: Listenable, collection: boolean ) => {
  const { addListener, removeListener, removeAllListeners } = prototype;
  prototype.addListener = function add( callback, keyPaths ) {
    const result = addListener.call( this, callback, keyPaths );
    const listeners = listening.get( this ) ?? { collection, keyPathsByCallback: new Map( ) };
    listeners.keyPathsByCallback.set( callback, keyPaths !== undefined );
    listening.set( this, listeners );
    return result;
  };
  prototype.removeListener = function remove( callback ) {
    const listeners = listening.get( this );
    listeners?.keyPathsByCallback.delete( callback );
    if ( listeners?.keyPathsByCallback.size === 0 ) listening.delete( this );
    return removeListener.call( this, callback );
  };
  prototype.removeAllListeners = function removeAll( ) {
    listening.delete( this );
    return removeAllListeners.call( this );
  };
};

let started = false;
export const startRealmListenerStats = ( ) => {
  if ( started ) return;
  started = true;
  countListeners( Realm.Collection.prototype as unknown as Listenable, true );
  countListeners( Realm.Object.prototype as unknown as Listenable, false );
};

// How many queries and objects are listened to
export const realmListenerCount = ( ) => listening.size;

// Listened-to queries ("Observation"), those of them that hear of any change
// rather than only some properties' ("Observation, any change"), and single
// objects ("Observation, one"), by type
export const realmListenersByType = ( ): Record<string, number> => {
  const counts: Record<string, number> = {};
  const count = ( key: string ) => { counts[key] = ( counts[key] ?? 0 ) + 1; };
  listening.forEach( ( { collection, keyPathsByCallback }, target ) => {
    const type = typeOf( target, collection );
    if ( !collection ) {
      count( `${type}, one` );
      return;
    }
    count( type );
    if ( [...keyPathsByCallback.values( )].includes( false ) ) count( `${type}, any change` );
  } );
  return counts;
};
