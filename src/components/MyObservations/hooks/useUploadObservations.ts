import { RealmContext } from "providers/contexts";
import {
  useCallback,
} from "react";
import Observation from "realmModels/Observation";
import type { RealmObservation } from "realmModels/types";
import { log } from "sharedHelpers/logger";
import { getTunable } from "sharedHelpers/tunableParams";
import useStore from "stores/useStore";

export const MS_BEFORE_TOOLBAR_RESET = 5_000;
export const MS_BEFORE_UPLOAD_TIMES_OUT = 60_000 * getTunable( "uploadTimeoutMinutes" );

const logger = log.extend( "useUploadObservations" );

const { useRealm } = RealmContext;

// eslint-disable-next-line no-undef
export default ( canUpload: boolean ) => {
  const realm = useRealm( );

  const setTotalToolbarIncrements = useStore( state => state.setTotalToolbarIncrements );
  const addToUploadQueue = useStore( state => state.addToUploadQueue );
  const setSkippedUploadUuids = useStore( state => state.setSkippedUploadUuids );
  const setStartUploadObservations = useStore( state => state.setStartUploadObservations );
  const setCannotUploadObservations = useStore( state => state.setCannotUploadObservations );

  const unsyncedList = Observation.filterUnsyncedObservations( realm );

  const createUploadQueueAllUnsynced = useCallback( async (
    skipSomeUuids: string[] | undefined,
  ) => {
    const uploadsUuids: string[] = [];
    const skipped: RealmObservation[] = [];
    Array.from<RealmObservation>( unsyncedList ).forEach( obs => {
      if ( skipSomeUuids?.includes( obs.uuid ) ) return;
      // Never upload observations missing required basics (location, date,
      // evidence, or taxon), regardless of mode.
      if ( typeof obs.missingBasics === "function" && obs.missingBasics() ) {
        skipped.push( obs );
        return;
      }
      uploadsUuids.push( obs.uuid );
    } );
    setSkippedUploadUuids( skipped.map( obs => obs.uuid ) );
    if ( skipped.length > 0 ) {
      const missing = {
        taxon: 0, location: 0, date: 0, evidence: 0,
      };
      skipped.forEach( obs => obs.missingBasicsFields( ).forEach( field => {
        missing[field] += 1;
      } ) );
      logger.infoWithExtra( "sync_skipped_incomplete", {
        skipped: skipped.length,
        queued: uploadsUuids.length,
        missingTaxon: missing.taxon,
        missingLocation: missing.location,
        missingDate: missing.date,
        missingEvidence: missing.evidence,
      } );
    }
    if ( uploadsUuids.length === 0 ) {
      return;
    }
    const uuidsQuery = uploadsUuids
      .map( ( uploadUuid: string ) => `'${uploadUuid}'` ).join( ", " );
    const uploads = realm.objects( "Observation" )
      .filtered( `uuid IN { ${uuidsQuery} }` );
    setTotalToolbarIncrements( uploads );
    addToUploadQueue( uploadsUuids );
    if ( canUpload ) {
      setStartUploadObservations( );
    } else {
      setCannotUploadObservations( );
    }
  }, [
    addToUploadQueue,
    canUpload,
    realm,
    setCannotUploadObservations,
    setSkippedUploadUuids,
    setStartUploadObservations,
    setTotalToolbarIncrements,
    unsyncedList,
  ] );

  const startUploadObservations = useCallback( async ( skipSomeUuids: string[] | undefined ) => {
    createUploadQueueAllUnsynced( skipSomeUuids );
  }, [
    createUploadQueueAllUnsynced,
  ] );

  const startUploadsFromMultiObsEdit = useCallback( async ( ) => {
    if ( canUpload ) {
      setStartUploadObservations( );
    } else {
      setCannotUploadObservations( );
    }
  }, [
    canUpload,
    setCannotUploadObservations,
    setStartUploadObservations,
  ] );

  return {
    startUploadObservations,
    startUploadsFromMultiObsEdit,
  };
};
