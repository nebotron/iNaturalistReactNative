import { markObservationUpdatesViewed } from "api/observations";

// Tapping a notification marks its observation's updates viewed, and so does
// the observation screen it opens, moments later
const SHARED_FOR_MS = 10 * 1000;

const recent = new Map<string, { sentAt: number; request: Promise<unknown> }>( );

// Marks an observation's updates viewed on the server, unless another caller
// did so just now. Then it waits for that request, and only sends its own if
// that one failed. Resolves to whether this call was the one that sent it.
const markUpdatesViewedOnce = async (
  { id }: { id: string },
  opts: { api_token: string | null },
): Promise<boolean> => {
  const last = recent.get( id );
  if ( last && Date.now( ) - last.sentAt < SHARED_FOR_MS ) {
    try {
      await last.request;
      return false;
    } catch {
      // Sent again below
    }
  }
  const request = markObservationUpdatesViewed( { id }, opts );
  const entry = { sentAt: Date.now( ), request };
  recent.set( id, entry );
  const forget = ( ) => {
    if ( recent.get( id ) === entry ) recent.delete( id );
  };
  try {
    await request;
  } catch ( error ) {
    forget( );
    throw error;
  }
  setTimeout( forget, SHARED_FOR_MS );
  return true;
};

export default markUpdatesViewedOnce;
