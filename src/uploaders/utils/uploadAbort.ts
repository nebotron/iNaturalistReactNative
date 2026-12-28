// The timeout is counted in steps this long. iOS suspends the app soon after it
// leaves the screen, and a single timer spanning that would come due the moment
// the app woke, aborting uploads that had only had seconds to run. With short
// timers, however long a suspension lasts, it uses up at most one step.
const TIMEOUT_STEP_MS = 5_000;

// An AbortController scoped to a single upload attempt.
//
// One upload's timeout aborts only that upload, not every concurrent one. It's
// linked to the session controller so cancelling the batch still reaches it.
//
// `release` must run when the attempt settles, however it settles, or the
// timer fires later at whatever is running by then (the session controller
// survives across batches).
const createUploadAbortController = (
  sessionSignal: AbortSignal | undefined,
  timeoutMs: number,
  onTimeout: ( ) => void,
): { signal: AbortSignal; release: ( ) => void } => {
  const controller = new AbortController( );

  let timeoutID: ReturnType<typeof setTimeout>;
  const countDown = ( remainingMs: number ) => {
    const stepMs = Math.min( TIMEOUT_STEP_MS, remainingMs );
    timeoutID = setTimeout( ( ) => {
      if ( remainingMs > stepMs ) {
        countDown( remainingMs - stepMs );
        return;
      }
      onTimeout( );
      controller.abort( );
    }, stepMs );
  };
  countDown( timeoutMs );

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
      clearTimeout( timeoutID );
      unsubscribe( );
    },
  };
};

export default createUploadAbortController;
