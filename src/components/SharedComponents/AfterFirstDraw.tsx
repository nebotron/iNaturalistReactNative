import type { PropsWithChildren } from "react";
import { startTransition, useEffect, useState } from "react";
import afterNextDraw from "sharedHelpers/afterNextDraw";

// Leaves its children out until the screen has been drawn once without them,
// for the part of a long screen that starts below the fold. Its own component,
// so adding them doesn't render the rest of the screen again.
const AfterFirstDraw = ( { children }: PropsWithChildren ) => {
  const [drawn, setDrawn] = useState( false );
  useEffect( ( ) => afterNextDraw( ( ) => {
    // A transition, so a tap meanwhile is handled first
    startTransition( ( ) => setDrawn( true ) );
  } ), [] );
  return drawn
    ? children
    : null;
};

export default AfterFirstDraw;
