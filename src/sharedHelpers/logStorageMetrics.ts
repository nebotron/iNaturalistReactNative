import { MMKV } from "react-native-mmkv";
import type Realm from "realm";
import getCacheContents from "sharedHelpers/cacheContents";
import { log } from "sharedHelpers/logger";
import { getRealmContents } from "sharedHelpers/realmSpace";
import getStorageMetrics from "sharedHelpers/storageMetrics";

const logger = log.extend( "logStorageMetrics" );

const INTERVAL_MS = 24 * 60 * 60 * 1000;
const LOGGED_AT_KEY = "loggedAt";
const store = new MMKV( { id: "storage-metrics-log" } );
let running = false;

// Logs what the app stores, at most once a day. Lists every file it has, which
// took 1-2 s after each launch, so it's for when the app goes to the
// background. The day counts from when the line is logged: iOS may suspend the
// app partway, and end it before it's opened again.
const logStorageMetrics = async ( realm?: Realm | null ) => {
  const sinceLast = Date.now( ) - ( store.getNumber( LOGGED_AT_KEY ) ?? 0 );
  // Negative if the clock has been set back since
  if ( running || ( sinceLast >= 0 && sinceLast < INTERVAL_MS ) ) return;
  running = true;
  try {
    const [metrics, contents] = await Promise.all( [
      getStorageMetrics( realm?.path ),
      getCacheContents( ),
    ] );
    logger.infoWithExtra( "storage_metrics", {
      ...metrics,
      ...contents,
      ...getRealmContents( realm ),
    } );
    store.set( LOGGED_AT_KEY, Date.now( ) );
  } catch ( error ) {
    logger.error( "logStorageMetrics failed", error );
  } finally {
    running = false;
  }
};

export default logStorageMetrics;
