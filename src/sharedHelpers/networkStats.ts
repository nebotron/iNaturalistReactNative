import { NativeModules } from "react-native";
import { fileDownloadsTotal } from "sharedHelpers/downloadToFile";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "networkStats" );

// What the app downloads and uploads, added up by kind of request, as one
// perf_net line on perf_disk's schedule (diskWriteStats.ts). MetricKit gives
// only a day's total: 0.4 to 3.5 GB a day on Wi-Fi (Dec 20-27), without saying
// of what. Totals rather than a line per request, since every line is itself
// uploaded and browsing makes thousands of requests.
//
// The counts are native (NetworkStats.h): React Native's requests, images, map
// tiles, and the app's own. Not seen: Apple's maps and Firebase's SDKs.
const TOP_KINDS = 20;

interface Totals { requests: number; cached: number; receivedKB: number; sentKB: number }

interface NetworkTotals {
  kinds: Record<string, Totals>;
  // Photos downloaded ahead of being shown since launch, and how many of
  // those have been shown, in all and by who asked (prefetchImageData)
  prefetch?: Record<string, number | Record<string, Record<string, number>>>;
}

const { ImageCropper } = NativeModules as {
  ImageCropper?: { networkTotals?: ( ) => Promise<NetworkTotals | null> };
};

let last: Record<string, Totals> = {};
let lastFiles = { downloads: 0, bytes: 0 };
let windowStart = Date.now( );
let running: Promise<void> = Promise.resolve( );

const toMB = ( kb: number ) => Math.round( ( kb / 1024 ) * 10 ) / 10;

const logWindow = async ( ) => {
  const totals = await ImageCropper?.networkTotals?.( );
  if ( !totals ) return;
  const now = Date.now( );
  const files = fileDownloadsTotal( );
  const kinds = Object.entries( totals.kinds ).map( ( [kind, total] ) => {
    const before = last[kind];
    return {
      kind,
      requests: total.requests - ( before?.requests ?? 0 ),
      cached: total.cached - ( before?.cached ?? 0 ),
      receivedKB: total.receivedKB - ( before?.receivedKB ?? 0 ),
      sentKB: total.sentKB - ( before?.sentKB ?? 0 ),
    };
  } ).filter( ( { requests, cached } ) => requests > 0 || cached > 0 );
  const fileDownloads = files.downloads - lastFiles.downloads;
  const fileKB = ( files.bytes - lastFiles.bytes ) / 1024;
  if ( kinds.length > 0 || fileDownloads > 0 ) {
    const sum = ( key: "requests" | "receivedKB" | "sentKB" ) => kinds
      .reduce( ( total, kind ) => total + kind[key], 0 );
    const byKind = [...kinds]
      .sort( ( a, b ) => ( b.receivedKB + b.sentKB ) - ( a.receivedKB + a.sentKB ) )
      .slice( 0, TOP_KINDS )
      .map( ( { kind, ...counts } ) => [kind, {
        requests: counts.requests,
        cached: counts.cached,
        receivedMB: toMB( counts.receivedKB ),
        sentMB: toMB( counts.sentKB ),
      }] );
    logger.infoWithExtra( "perf_net", {
      windowSec: Math.round( ( now - windowStart ) / 1000 ),
      requests: sum( "requests" ) + fileDownloads,
      receivedMB: toMB( sum( "receivedKB" ) + fileKB ),
      sentMB: toMB( sum( "sentKB" ) ),
      byKind: JSON.stringify( Object.fromEntries( byKind ) ),
      fileDownloads,
      fileDownloadsMB: toMB( fileKB ),
      prefetchSinceLaunch: JSON.stringify( totals.prefetch ?? {} ),
    } );
  }
  last = totals.kinds;
  lastFiles = files;
  windowStart = now;
};

export const logNetworkStats = ( ) => {
  running = running.then( logWindow ).catch( ( ) => undefined );
  return running;
};

// The native side counts from when it's first asked
export const startNetworkStats = ( ) => {
  ImageCropper?.networkTotals?.( ).catch( ( ) => null );
};
