import { act } from "@testing-library/react-native";
import { DOUBLE_TAP_MAX_DELAY_MS } from "sharedHooks/imageZoom/constants";

// Jest's modern fake timers put a clock on setTimeout
const usingFakeTimers = ( ) => typeof setTimeout.clock !== "undefined"
  || jest.isMockFunction( setTimeout );

// A tap on a zoomable photo tile acts only once the double-tap window has
// passed (useTapUnlessDoubleTap): wait that out after pressing one.
export const waitOutDoubleTap = async ( ) => {
  const wait = DOUBLE_TAP_MAX_DELAY_MS + 10;
  if ( usingFakeTimers( ) ) {
    await act( async ( ) => { jest.advanceTimersByTime( wait ); } );
    return;
  }
  await act( ( ) => new Promise( resolve => { setTimeout( resolve, wait ); } ) );
};

export default waitOutDoubleTap;
