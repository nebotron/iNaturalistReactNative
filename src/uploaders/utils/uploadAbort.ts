// An AbortController scoped to a single upload attempt.
//
// One upload's timeout aborts only that upload, not every concurrent one. It's
// linked to the session controller so cancelling the batch still reaches it.
//
// `release` must run when the attempt settles, however it settles, or the
// timer fires later at whatever is running by then (the session controller
// survives across batches).
//
// `extend` restarts the full timeout, for each step of the upload that
// finishes (a photo or sound sent or attached, the observation saved), so the
// limit is on a step that makes no progress rather than on the whole upload.
// A fixed 5 minutes from the start aborted uploads of several photos over a
// slow cellular uplink midway, and the retry sent the photo in progress again
// (44 of 57 upload failures, Nov 30 - Dec 3).
const createUploadAbortController = (
  sessionSignal: AbortSignal | undefined,
  timeoutMs: number,
  onTimeout: ( ) => void,
): { signal: AbortSignal; release: ( ) => void; extend: ( ) => void } => {
  const controller = new AbortController( );

  const startTimer = ( ) => setTimeout( ( ) => {
    onTimeout( );
    controller.abort( );
  }, timeoutMs );
  let timeoutID: ReturnType<typeof setTimeout> | null = startTimer( );

  let unsubscribe: ( ) => void = ( ) => {};
  if ( sessionSignal?.aborted ) {
    controller.abort( );
  } else if ( sessionSignal ) {
    const onSessionAbort = ( ) => controller.abort( );
    sessionSignal.addEventListener( "abort", onSessionAbort );
    unsubscribe = ( ) => sessionSignal.removeEventListener( "abort", onSessionAbort );
  }

  return {
    signal: controller.signal,
    release: ( ) => {
      if ( timeoutID !== null ) clearTimeout( timeoutID );
      timeoutID = null;
      unsubscribe( );
    },
    extend: ( ) => {
      // Not after release, nor once aborted
      if ( timeoutID === null || controller.signal.aborted ) return;
      clearTimeout( timeoutID );
      timeoutID = startTimer( );
    },
  };
};

export default createUploadAbortController;
