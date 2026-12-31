import { MMKV } from "react-native-mmkv";
import type Realm from "realm";
import type { RealmObservation } from "realmModels/types";
import { log } from "sharedHelpers/logger";
import type { PhotoCameraInfo } from "sharedHelpers/photoCameraInfo";
import { parseCameraInfo } from "sharedHelpers/savedCameraInfo";

const logger = log.extend( "photoMetadataStats" );

const INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGGED_AT_KEY = "loggedAt";
const store = new MMKV( { id: "photo-metadata-log" } );

// Observations read between pauses, so leaving the app isn't held up
const BATCH_SIZE = 200;
const pause = ( ) => new Promise<void>( resolve => { setTimeout( resolve, 0 ); } );

type Totals = Record<string, [photos: number, bytes: number]>;

const add = ( totals: Totals, name: string, value: unknown ) => {
  const total = totals[name] ?? [0, 0];
  total[0] += 1;
  total[1] += JSON.stringify( value ).length;
  totals[name] = total;
};

// Largest first, as {"name":[photos, KB]}
const summarize = ( totals: Totals ) => JSON.stringify( Object.fromEntries(
  Object.entries( totals )
    .sort( ( a, b ) => b[1][1] - a[1][1] )
    .map( ( [name, [photos, bytes]] ) => [name, [photos, Math.round( bytes / 102.4 ) / 10]] ),
) );

// Every kind of metadata saved with the observations' photos (cameraInfo): on how
// many photos, and how much of the database it takes. Reads them all rather than a
// sample, which would miss what only a rarely used camera writes. Names and sizes
// only, never values: the log can be read by anyone, and the values include
// coordinates and serial numbers. Null if the database was closed meanwhile.
export const getPhotoMetadataStats = async ( realm: Realm ) => {
  const fields: Totals = {};
  const tags: Totals = {};
  const makes: Record<string, number> = {};
  let photos = 0;
  let bytes = 0;
  const count = ( json?: string | null ) => {
    if ( !json ) return;
    photos += 1;
    bytes += json.length;
    let info: PhotoCameraInfo;
    try {
      info = parseCameraInfo( json );
    } catch {
      return;
    }
    const { metadata = [], ...shown } = info;
    Object.entries( shown ).forEach( ( [name, value] ) => add( fields, name, value ) );
    metadata.forEach( ( [tag, value] ) => add( tags, tag, value ) );
    const make = info.camera?.split( " " )[0] ?? "unknown";
    makes[make] = ( makes[make] ?? 0 ) + 1;
  };
  const observations = realm.objects<RealmObservation>( "Observation" )
    .filtered( "ANY observationPhotos.cameraInfo != nil" )
    .snapshot( );
  for ( let i = 0; i < observations.length; i += 1 ) {
    if ( i > 0 && i % BATCH_SIZE === 0 ) {
      // eslint-disable-next-line no-await-in-loop
      await pause( );
      if ( realm.isClosed ) return null;
    }
    const observation = observations[i];
    // One deleted since the snapshot is no longer valid
    const infos = observation?.isValid( )
      ? Array.from( observation.observationPhotos ?? [], photo => photo.cameraInfo )
      : [];
    infos.forEach( count );
  }
  return {
    photos,
    totalKB: Math.round( bytes / 1024 ),
    makes: JSON.stringify( makes ),
    fields: summarize( fields ),
    tagCount: Object.keys( tags ).length,
    tags: summarize( tags ),
  };
};

let running = false;

// At most once a week, for when the app goes to the background
export const logPhotoMetadataStats = async ( realm?: Realm | null ) => {
  if ( running || !realm || realm.isClosed ) return;
  const startedAt = Date.now( );
  const sinceLast = startedAt - ( store.getNumber( LOGGED_AT_KEY ) ?? 0 );
  // Negative if the clock has been set back since
  if ( sinceLast >= 0 && sinceLast < INTERVAL_MS ) return;
  running = true;
  try {
    const stats = await getPhotoMetadataStats( realm );
    if ( !stats?.photos ) return;
    logger.infoWithExtra( "photo_metadata_tags", { ...stats, ms: Date.now( ) - startedAt } );
    store.set( LOGGED_AT_KEY, startedAt );
  } catch ( error ) {
    logger.error( "logPhotoMetadataStats failed", error );
  } finally {
    running = false;
  }
};
