import NetInfo from "@react-native-community/netinfo";

// What the "Upload: Slow completion" line needs to say why an upload was
// slow. Slow uploads took a median of 77 s, 60 s of it uploading one photo
// (42 lines, Nov 29 - Dec 1), and 16 timed out with 6 in flight, without
// saying whether that was the file's size, the connection, or uploads running
// side by side and sharing it.

interface UploadRecord {
  // Most uploads running at once, this one included, while it ran
  peakInFlight: number;
  mediaBytes: number;
  mediaItems: number;
  slowestItemMs: number;
}

const active = new Map<string, UploadRecord>( );

export interface UploadStatsHandle {
  record: UploadRecord;
  end: ( ) => void;
}

// Call when an observation's upload starts, and end( ) the result when it
// finishes, however it finishes
export const beginUploadStats = ( observationUUID: string ): UploadStatsHandle => {
  const record: UploadRecord = {
    peakInFlight: 0, mediaBytes: 0, mediaItems: 0, slowestItemMs: 0,
  };
  active.set( observationUUID, record );
  active.forEach( other => {
    other.peakInFlight = Math.max( other.peakInFlight, active.size );
  } );
  return {
    record,
    end: ( ) => {
      if ( active.get( observationUUID ) === record ) active.delete( observationUUID );
    },
  };
};

// A photo or sound of this observation went up: its file's size, and how long
// sending it took
export const noteMediaUploaded = ( observationUUID: string, bytes: number, ms: number ) => {
  const record = active.get( observationUUID );
  if ( !record ) return;
  record.mediaBytes += bytes;
  record.mediaItems += 1;
  record.slowestItemMs = Math.max( record.slowestItemMs, ms );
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

export const describeUploadStats = ( { record }: UploadStatsHandle, connection: string ) => (
  `, media bytes: ${Math.round( record.mediaBytes / 1024 )}KB in ${record.mediaItems}`
    + `, slowest item: ${record.slowestItemMs}ms`
    + `, in flight: ${record.peakInFlight}`
    + `, network: ${connection}`
);
