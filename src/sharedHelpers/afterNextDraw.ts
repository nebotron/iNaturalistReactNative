/* global cancelAnimationFrame, requestAnimationFrame */

// Runs something once the frame being rendered now is on screen: a timer set in
// a frame callback fires after that frame is drawn. Returns a function that
// cancels it.
const afterNextDraw = ( callback: ( ) => void ): ( ( ) => void ) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame( ( ) => {
    timer = setTimeout( callback, 0 );
  } );
  return ( ) => {
    cancelAnimationFrame( frame );
    clearTimeout( timer );
  };
};

export default afterNextDraw;
