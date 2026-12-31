const STALL_MS = 30 * 1000;

// Calls onStall once, when an import goes STALL_MS without a photo landing. An
// import that is slow but still moving isn't stalled: timed from its start, 18
// photos copied at 2 s each were reported as an error.
const watchForImportStall = ( onStall: ( ) => void ) => {
  let over = false;
  const start = ( ) => setTimeout( ( ) => {
    over = true;
    onStall( );
  }, STALL_MS );
  let timer = start( );
  return {
    // A photo landed, or failed to
    progressed: ( ) => {
      if ( over ) return;
      clearTimeout( timer );
      timer = start( );
    },
    stop: ( ) => {
      over = true;
      clearTimeout( timer );
    },
  };
};

export default watchForImportStall;
