import { MMKV } from "react-native-mmkv";
import type Realm from "realm";
import { OBSERVATION_SAVING_FINGERPRINT } from "sharedHelpers/appCommit";
import hashString from "sharedHelpers/hashString";
import type { RewriteReason } from "sharedHelpers/observationRewriteStats";
import { recordObservationRewrite } from "sharedHelpers/observationRewriteStats";

// A list refetch (My Observations pages, pull to refresh, every return to the
// tab) mostly returns observations exactly as they were, and writing one anyway
// is never a no-op: _synced_at changes, and the embedded photo, sound, field
// value and project lists are deleted and recreated wholesale, because
// "modified" can't merge into embedded objects. That made My Observations the
// app's heaviest disk writer by far (~400 MB/min while open, per MetricKit).
// Skipping a payload identical to the last one written for that observation
// leaves Realm exactly as rewriting it would have: the local-only fields
// mapApiToRealm carries over are carried over again, and a payload with
// different fields (a detail fetch after a list fetch) differs anyway.

interface RemoteObservation {
  uuid?: string;
  observation_sounds?: unknown[] | null;
}

// Realm is written the same way from an empty observation_sounds as from none,
// so the two count as the same payload. The field was in only one of the two
// payloads in up to 59% of the rewrites compared on Dec 30. Whether it was empty
// then isn't known (the public API leaves an empty one out), so if
// realm_write_summary still lists observation_sounds, real sounds are missing
// from some responses.
const comparable = <T extends RemoteObservation>( obs: T ): Omit<T, "observation_sounds"> | T => {
  if ( !( "observation_sounds" in obs ) || obs.observation_sounds?.length ) return obs;
  const { observation_sounds: _none, ...rest } = obs;
  return rest;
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
const MAX_HASHES = 20000;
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

// Splits off the observations whose payload was the last one written for them
// (and which are still in Realm), and returns the rest with a function that
// records them as written. Call it only once their write has committed, so a
// failed write is retried in full next time.
const withoutUnchangedRemoteObservations = <T extends RemoteObservation>(
  remoteObservations: T[],
  realm: Realm,
): [T[], ( ) => void] => {
  const changed: [T, number, RewriteReason][] = [];
  remoteObservations.forEach( obs => {
    const payloadHash = hashString( JSON.stringify( comparable( obs ) ) );
    const lastHash = obs.uuid
      ? lastWrittenHashes.getNumber( obs.uuid )
      : undefined;
    // Not in Realm, though written before, if deleted locally since (e.g.
    // signed out, or removed while offline)
    if ( !obs.uuid || !realm.objectForPrimaryKey( "Observation", obs.uuid ) ) {
      changed.push( [obs, payloadHash, "new"] );
    } else if ( lastHash === payloadHash ) {
      recordObservationRewrite( "unchanged", obs );
    } else {
      changed.push( [obs, payloadHash, lastHash === undefined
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
    changed.forEach( ( [obs, payloadHash, reason] ) => {
      recordObservationRewrite( reason, comparable( obs ) );
      if ( !obs.uuid ) return;
      if ( lastWrittenHashes.getNumber( obs.uuid ) === undefined ) hashCount += 1;
      lastWrittenHashes.set( obs.uuid, payloadHash );
    } );
  };
  return [changed.map( ( [obs] ) => obs ), markWritten];
};

export default withoutUnchangedRemoteObservations;
