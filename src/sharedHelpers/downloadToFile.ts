import type { DownloadFileOptionsT } from "@dr.pogodin/react-native-fs";
import { downloadFile } from "@dr.pogodin/react-native-fs";
import { countDiskWrite } from "sharedHelpers/diskWriters";

// For perf_net (networkStats.ts), whose native counts don't see these
let downloads = 0;
let downloadedBytes = 0;
export const fileDownloadsTotal = ( ) => ( { downloads, bytes: downloadedBytes } );

// downloadFile, but always settling. On iOS a download that breaks off partway
// (a dropped connection, a timeout, the app suspended) and could be resumed
// only calls `resumable`: its promise neither resolves nor rejects, so whatever
// awaited it, and any queue slot it held, hung until the app was relaunched.
const downloadToFile = ( options: DownloadFileOptionsT ) => new Promise<{
  statusCode: number;
}>( ( resolve, reject ) => {
  downloadFile( {
    ...options,
    resumable: ( ) => reject( new Error( "Download interrupted" ) ),
  } ).promise.then( result => {
    downloads += 1;
    downloadedBytes += result.bytesWritten ?? 0;
    countDiskWrite( "download", result.bytesWritten ?? 0 );
    resolve( result );
  }, reject );
} );

export default downloadToFile;
