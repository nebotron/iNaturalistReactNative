import NetInfo from "@react-native-community/netinfo";

// What the "Upload: Slow completion" line needs to say why an upload was
// slow. Slow uploads took a median of 77 s, 60 s of it uploading one photo
// (42 lines, Nov 29 - Dec 1), and 16 timed out with 6 in flight, without
// saying whether that was the file's size, the connection, or uploads running
// side by side and sharing it.

interface UploadStats {
  // Most observations sending media at once, this one included, while it did
  peakInFlight: number;
  mediaBytes: number;
  mediaItems: number;
  slowestItemMs: number;
}

// By observation UUID, until the upload's outcome is logged
const stats = new Map<string, UploadStats>( );
const sending = new Set<string>( );

// Call when an observation starts sending its media; call what it returns
// when it stops, however it stops
export const beginUploadStats = ( observationUUID: string ): ( ) => void => {
  stats.set( observationUUID, {
    peakInFlight: 0, mediaBytes: 0, mediaItems: 0, slowestItemMs: 0,
  } );
  sending.add( observationUUID );
  sending.forEach( uuid => {
    const record = stats.get( uuid );
    if ( record ) record.peakInFlight = Math.max( record.peakInFlight, sending.size );
  } );
  return ( ) => { sending.delete( observationUUID ); };
};

// A photo or sound of this observation went up: its file's size, and how long
// sending it took
export const noteMediaUploaded = ( observationUUID: string, bytes: number, ms: number ) => {
  const record = stats.get( observationUUID );
  if ( !record ) return;
  record.mediaBytes += bytes;
  record.mediaItems += 1;
  record.slowestItemMs = Math.max( record.slowestItemMs, ms );
};

// The observation's stats, which are then forgotten
export const takeUploadStats = ( observationUUID: string ): UploadStats | undefined => {
  const record = stats.get( observationUUID );
  stats.delete( observationUUID );
  return record;
};

// "wifi", "cellular 4g" and the like
export const describeConnection = async ( ): Promise<string> => {
  try {
    const state = await NetInfo.fetch( );
    const generation = state.type === "cellular"
      ? state.details?.cellularGeneration
      : null;
    return generation
      ? `${state.type} ${generation}`
      : String( state.type );
  } catch {
    return "unknown";
  }
};

export const describeUploadStats = ( record: UploadStats | undefined, connection: string ) => (
  `, media bytes: ${Math.round( ( record?.mediaBytes ?? 0 ) / 1024 )}KB`
    + ` in ${record?.mediaItems ?? 0}`
    + `, slowest item: ${record?.slowestItemMs ?? 0}ms`
    + `, in flight: ${record?.peakInFlight ?? 0}`
    + `, network: ${connection}`
);
