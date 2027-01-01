import { MMKV } from "react-native-mmkv";
import type Realm from "realm";
import { OBSERVATION_SAVING_FINGERPRINT } from "sharedHelpers/appCommit";
import hashString from "sharedHelpers/hashString";
import type { RewriteReason } from "sharedHelpers/observationRewriteStats";
import {
  recordListFields,
  recordListMismatch,
  recordObservationRewrite,
} from "sharedHelpers/observationRewriteStats";

// A list refetch (My Observations pages, pull to refresh, every return to the
// tab) mostly returns observations exactly as they were, and writing one anyway
// is never a no-op: _synced_at changes, and the embedded photo, sound, field
// value and project lists are deleted and recreated wholesale, because
// "modified" can't merge into embedded objects. That made My Observations the
// app's heaviest disk writer by far (~400 MB/min while open, per MetricKit).
// Skipping a payload identical to the last one written for that observation
// leaves Realm exactly as rewriting it would have: the local-only fields
// mapApiToRealm carries over are carried over again.
// A list asks for fewer fields than the detail screen, so its payload is also
// skipped when it has the same values for those fields as the last one written.
// Each used to look like a change to the other: in 90 rewrites compared on the
// newest builds (Dec 30) no other difference was listed, and the list's
// write dropped the detail it lacks.

// The `fields` of an API request
export interface RequestedFields { readonly [field: string]: boolean | RequestedFields }

interface RemoteUser {
  identifications_count?: number;
  observations_count?: number;
}

interface RemoteObservation {
  uuid?: string;
  observation_sounds?: unknown[] | null;
  user?: RemoteUser | null;
  identifications?: { user?: RemoteUser | null }[] | null;
  comments?: { user?: RemoteUser | null }[] | null;
}

// Everyone's totals come with every observation of theirs, so adding one
// identification made all of the user's own look changed: nothing else differed in
// 43 of 54 rewrites compared on the evening of Dec 31. Nothing shows the totals
// saved with an observation: a profile fetches its own, and useUserMe keeps the
// signed-in user's up to date.
const withoutUserTotals = <T extends { user?: RemoteUser | null }>( item: T ): T => {
  if ( !item.user ) return item;
  const {
    identifications_count: _identifications,
    observations_count: _observations,
    ...user
  } = item.user;
  return { ...item, user };
};

// Realm is written the same way from an empty observation_sounds as from none,
// so the two count as the same payload. The field was in only one of the two
// payloads in up to 59% of the rewrites compared on Dec 30. Whether it was empty
// then isn't known (the public API leaves an empty one out), so if
// realm_write_summary still lists observation_sounds, real sounds are missing
// from some responses.
const comparable = ( observation: RemoteObservation ): RemoteObservation => {
  // A copy, since the payload itself is what gets saved
  const obs = { ...withoutUserTotals( observation ) };
  if ( obs.identifications ) obs.identifications = obs.identifications.map( withoutUserTotals );
  if ( obs.comments ) obs.comments = obs.comments.map( withoutUserTotals );
  if ( !( "observation_sounds" in obs ) || obs.observation_sounds?.length ) return obs;
  const { observation_sounds: _none, ...rest } = obs;
  return rest;
};

// The payload's values for these fields alone, in the fields' order, less the empty
// ones: null and absent are saved the same. uuids come with every response, asked
// for or not.
const pickFields = ( value: unknown, fields: RequestedFields ): unknown => {
  if ( Array.isArray( value ) ) return value.map( item => pickFields( item, fields ) );
  if ( typeof value !== "object" || value === null ) return value;
  const values = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries( fields )
      .filter( ( [field] ) => values[field] !== undefined && values[field] !== null )
      .map( ( [field, nested] ) => [
        field,
        typeof nested === "object"
          ? pickFields( values[field], nested )
          : values[field],
      ] ),
  );
};

// Hash of the API payload each observation was last written from, by uuid, so
// the payloads themselves needn't be kept.
// Kept on disk: held only in memory, the first list fetch after every launch
// rewrote every observation again (My Observations was still writing
// ~330 MB/min on build 1113). Code that maps payloads into Realm differently
// has to write them all again, so the hashes are dropped when it changes
// (scripts/writeAppCommit.js), and the store is cleared rather than left to grow
// past MAX_HASHES. They used to be dropped with every build, which left nothing
// to compare with for 93% of the rewrites on the newest build (Dec 30).
const FINGERPRINT_KEY = "_fingerprint";
// Up to two per observation
const MAX_HASHES = 40000;
// Hash of a detail payload's values for the list fields
const listKey = ( uuid: string ) => `${uuid}:list`;
const lastWrittenHashes = new MMKV( { id: "unchanged-remote-observations" } );
const resetHashes = ( ) => {
  lastWrittenHashes.clearAll( );
  lastWrittenHashes.set( FINGERPRINT_KEY, OBSERVATION_SAVING_FINGERPRINT );
};
if ( lastWrittenHashes.getString( FINGERPRINT_KEY ) !== OBSERVATION_SAVING_FINGERPRINT ) {
  resetHashes( );
}
// Counted once, then kept up to date, so a write needn't list every key
let hashCount = lastWrittenHashes.getAllKeys( ).length;

const setHash = ( key: string, hash: number ) => {
  if ( lastWrittenHashes.getNumber( key ) === undefined ) hashCount += 1;
  lastWrittenHashes.set( key, hash );
};
const deleteHash = ( key: string ) => {
  if ( lastWrittenHashes.getNumber( key ) === undefined ) return;
  hashCount -= 1;
  lastWrittenHashes.delete( key );
};

// Splits off the observations whose payload was the last one written for them
// (and which are still in Realm), and returns the rest with a function that
// records them as written. Call it only once their write has committed, so a
// failed write is retried in full next time. fromList: the payloads are from a
// request for a list, and listFields what it shares with every other request.
const withoutUnchangedRemoteObservations = <T extends RemoteObservation>(
  remoteObservations: T[],
  realm: Realm,
  { listFields, fromList }: { listFields: RequestedFields; fromList: boolean },
): [T[], ( ) => void] => {
  const listValues = ( obs: T ) => pickFields( comparable( obs ), listFields );
  const hashOf = ( values: unknown ) => hashString( JSON.stringify( values ) );
  // With the payload's hash and list values from before it's mapped for Realm, which
  // can add to it
  const changed: [T, number, unknown, RewriteReason][] = [];
  remoteObservations.forEach( obs => {
    const payloadHash = hashOf( comparable( obs ) );
    const lastHash = obs.uuid
      ? lastWrittenHashes.getNumber( obs.uuid )
      : undefined;
    // Not in Realm, though written before, if deleted locally since (e.g.
    // signed out, or removed while offline)
    if ( !obs.uuid || !realm.objectForPrimaryKey( "Observation", obs.uuid ) ) {
      changed.push( [obs, payloadHash, listValues( obs ), "new"] );
    } else if ( lastHash === payloadHash ) {
      recordObservationRewrite( "unchanged", obs );
    } else if ( fromList
      && lastWrittenHashes.getNumber( listKey( obs.uuid ) ) === hashOf( listValues( obs ) ) ) {
      recordObservationRewrite( "unchangedInList", obs );
    } else {
      changed.push( [obs, payloadHash, listValues( obs ), lastHash === undefined
        ? "unrecorded"
        : "changed"] );
    }
  } );
  // A caller's enclosing transaction could still be cancelled after the write
  const commitsItself = !realm.isInTransaction;
  const markWritten = ( ) => {
    if ( !commitsItself || changed.length === 0 ) return;
    if ( hashCount > MAX_HASHES ) {
      resetHashes( );
      hashCount = 1;
    }
    changed.forEach( ( [obs, payloadHash, values, reason] ) => {
      recordObservationRewrite( reason, comparable( obs ) );
      if ( !obs.uuid ) return;
      if ( fromList && reason === "changed" ) {
        recordListMismatch(
          obs.uuid,
          lastWrittenHashes.getNumber( listKey( obs.uuid ) ) === undefined
            ? null
            : values,
        );
      }
      setHash( obs.uuid, payloadHash );
      if ( fromList ) {
        deleteHash( listKey( obs.uuid ) );
      } else {
        setHash( listKey( obs.uuid ), hashOf( values ) );
        recordListFields( obs.uuid, values );
      }
    } );
  };
  return [changed.map( ( [obs] ) => obs ), markWritten];
};

export default withoutUnchangedRemoteObservations;
