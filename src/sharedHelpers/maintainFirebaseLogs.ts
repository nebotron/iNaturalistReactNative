import { MMKV } from "react-native-mmkv";
import { maintainAnimalCropLog } from "sharedHelpers/animalCropLog";
import { maintainBrightnessLog } from "sharedHelpers/brightnessLog";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "maintainFirebaseLogs" );

const INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAINTAINED_AT_KEY = "maintainedAt";
const store = new MMKV( { id: "firebase-log-maintenance" } );

// Retries crops and brightnesses Firebase never got and drops old synced ones,
// at most once a day. Reads every entry, which held the JS thread for 30-50 ms
// when it was done on each launch, so it's for when the app goes to the
// background.
const maintainFirebaseLogs = async ( ) => {
  const now = Date.now( );
  const sinceLast = now - ( store.getNumber( MAINTAINED_AT_KEY ) ?? 0 );
  // Negative if the clock has been set back since
  if ( sinceLast >= 0 && sinceLast < INTERVAL_MS ) return;
  store.set( MAINTAINED_AT_KEY, now );
  try {
    await Promise.all( [maintainAnimalCropLog( ), maintainBrightnessLog( )] );
  } catch ( error ) {
    logger.error( "maintainFirebaseLogs failed", error );
  }
};

export default maintainFirebaseLogs;
