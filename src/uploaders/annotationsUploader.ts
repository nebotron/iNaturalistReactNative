import { createAnnotation, deleteAnnotation } from "api/annotations";
import { INatApiError } from "api/error";
import type { ApiAnnotation, ApiResponse } from "api/types";
import type Realm from "realm";
import type { RealmAnnotation, RealmObservation } from "realmModels/types";
import { log } from "sharedHelpers/logger";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";

const logger = log.extend( "annotationsUploader" );

interface UploadOptions {
  api_token?: string;
  signal: AbortSignal;
}

// Looked up again after each request, since the embedded annotations are
// replaced if the observation is saved while a request is in flight
function writeLiveAnnotation(
  realm: Realm,
  observationUUID: string,
  annotationUUID: string,
  write: ( annotation: RealmAnnotation ) => void,
) {
  if ( realm.isClosed ) return;
  const annotation = realm
    .objectForPrimaryKey<RealmObservation>( "Observation", observationUUID )
    ?.annotations
    ?.find( a => a.uuid === annotationUUID );
  if ( !annotation ) return;
  safeRealmWrite( realm, ( ) => write( annotation ), "saving synced annotation" );
}

const hasStatus = ( error: unknown, statuses: number[] ) => error instanceof INatApiError
  && statuses.includes( error.status );

async function uploadAnnotations(
  obsUUID: string,
  observation: RealmObservation,
  options: UploadOptions,
  realm: Realm,
): Promise<void> {
  // Plain copies, since the live ones may not outlast the requests
  const annotations = ( observation.annotations || [] ).map( a => ( {
    uuid: a.uuid,
    controlled_attribute_id: a.controlled_attribute_id,
    controlled_value_id: a.controlled_value_id,
    toDelete: !!a._pending_deletion,
    needsSync: a.needsSync( ),
  } ) );
  const removeLocal = ( uuid: string ) => writeLiveAnnotation(
    realm,
    observation.uuid,
    uuid,
    annotation => realm.delete( annotation ),
  );

  // Deletions first, because the server allows only one Alive or Dead value.
  // One at a time, as each request reindexes the same observation.
  /* eslint-disable no-await-in-loop, no-restricted-syntax */
  for ( const annotation of annotations.filter( a => a.toDelete ) ) {
    if ( !annotation.needsSync ) {
      try {
        await deleteAnnotation( annotation.uuid, options );
      } catch ( error ) {
        // Already gone
        if ( !hasStatus( error, [403, 404] ) ) throw error;
      }
    }
    removeLocal( annotation.uuid );
  }

  for ( const annotation of annotations.filter( a => a.needsSync && !a.toDelete ) ) {
    try {
      const response = await createAnnotation( {
        resource_type: "Observation",
        resource_id: obsUUID,
        controlled_attribute_id: annotation.controlled_attribute_id,
        controlled_value_id: annotation.controlled_value_id,
      }, options ) as ApiResponse<ApiAnnotation> | null;
      const serverUUID = response?.results?.[0]?.uuid;
      writeLiveAnnotation( realm, observation.uuid, annotation.uuid, live => {
        live._synced_at = new Date( );
        // Deleting it later takes the server's uuid
        if ( serverUUID ) live.uuid = serverUUID;
      } );
    } catch ( error ) {
      // The server has it already, or doesn't allow it for this taxon. Trying
      // again won't change that, and would keep the observation from ever
      // finishing its upload.
      if ( !hasStatus( error, [422] ) ) throw error;
      logger.warn(
        `Annotation ${annotation.controlled_attribute_id}|${annotation.controlled_value_id}`
        + ` rejected for ${obsUUID}`,
        error,
      );
      removeLocal( annotation.uuid );
    }
  }
  /* eslint-enable no-await-in-loop, no-restricted-syntax */
}

export default uploadAnnotations;
