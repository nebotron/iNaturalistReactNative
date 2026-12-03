interface RejectionTrackerOptions {
  allRejections: boolean;
  onUnhandled: ( id: number, error: unknown ) => void;
}

interface HermesInternalType {
  enablePromiseRejectionTracker?: ( options: RejectionTrackerOptions ) => void;
}

// Turns on Hermes's tracker for unhandled promise rejections and reports each
// one to onUnhandled. Returns whether the tracker was turned on, which it can't
// be on an engine without HermesInternal or without the tracker.
const trackUnhandledPromiseRejections = (
  onUnhandled: ( error: unknown ) => void,
): boolean => {
  // Read it off the global object: naming HermesInternal directly throws a
  // ReferenceError on an engine that doesn't define it, optional chaining or not
  const hermes = ( global as { HermesInternal?: HermesInternalType } ).HermesInternal;
  if ( typeof hermes?.enablePromiseRejectionTracker !== "function" ) {
    return false;
  }
  hermes.enablePromiseRejectionTracker( {
    allRejections: true,
    onUnhandled: ( _id, error ) => onUnhandled( error ),
  } );
  return true;
};

export default trackUnhandledPromiseRejections;
