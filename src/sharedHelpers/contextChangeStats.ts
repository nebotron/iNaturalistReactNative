import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "contextChangeStats" );

// How often the app's Explore and stack-host providers handed out a new value, as
// one perf_ctx line at most every SUMMARY_INTERVAL_MS and on backgrounding.
// A new value makes React walk the provider's whole subtree looking for
// consumers (propagateParentContextChanges), which was 1-32% of JS samples in
// 13 of 15 profiles that name functions (builds 1125-1129), and the profiles
// can't say which provider set it off.
const SUMMARY_INTERVAL_MS = 10 * 60 * 1000;

// Per provider: values committed after its first, and providers mounted
let changes: Record<string, number> = {};
let mounts: Record<string, number> = {};
let windowStart = Date.now( );
let listening = false;

export const flushContextChangeStats = ( now = Date.now( ) ) => {
  const windowSec = Math.round( ( now - windowStart ) / 1000 );
  windowStart = now;
  if ( Object.keys( changes ).length + Object.keys( mounts ).length === 0 ) return;
  logger.infoWithExtra( "perf_ctx", { windowSec, changes, mounts } );
  changes = {};
  mounts = {};
};

const count = ( tally: Record<string, number>, name: string ) => {
  tally[name] = ( tally[name] ?? 0 ) + 1;
  if ( !listening ) {
    listening = true;
    // Backgrounding may be the last chance before the process is killed
    AppState.addEventListener( "change", state => {
      if ( state === "background" ) flushContextChangeStats( );
    } );
  }
  if ( Date.now( ) - windowStart >= SUMMARY_INTERVAL_MS ) flushContextChangeStats( );
};

// Counts each value a provider commits, from the provider that creates it.
// Counted after commit, so a render React throws away isn't counted.
export const useContextChangeCount = ( name: string, value: unknown ) => {
  const mounted = useRef( false );
  useEffect( ( ) => {
    count( mounted.current
      ? changes
      : mounts, name );
    mounted.current = true;
  }, [name, value] );
};
