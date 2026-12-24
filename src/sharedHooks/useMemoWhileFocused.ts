import { useIsFocused } from "@react-navigation/native";
import type { DependencyList } from "react";
import { useRef } from "react";

const sameDeps = ( a: DependencyList, b: DependencyList ) => a.length === b.length
  && a.every( ( dep, i ) => Object.is( dep, b[i] ) );

// useMemo that stops recomputing while its screen is out of sight, returning
// what it last computed, and catches up once the screen is focused again.
//
// For derivations that walk every observation: My Observations stays mounted
// under the photo picker, the cropper and Group Photos, and an import saves
// its observations in the background after the user has moved on. Each save
// handed it a new Realm collection, and each one re-walked every observation
// for a list nobody could see: 25 of the 60 samples in the heaviest JS stacks
// while the picker opened (perf_transition_js, Dec 5), as the previous import
// finished saving.
//
// The last value lives in a ref read during render, which react-hooks/refs
// warns about because a ref doesn't re-render anything. Nothing here needs it
// to: the deps and focus changes that matter re-render the caller already, and
// a value written by a render React then discards is still what those deps
// derive. Holding it in state instead means setting state during render, which
// runs every hook of the caller twice on each change while it is on screen.
/* eslint-disable react-hooks/refs */
const useMemoWhileFocused = <T>( compute: ( ) => T, deps: DependencyList ): T => {
  const isFocused = useIsFocused( );
  const lastRef = useRef<{ deps: DependencyList; value: T } | null>( null );
  const last = lastRef.current;
  if ( last && ( !isFocused || sameDeps( last.deps, deps ) ) ) return last.value;
  const value = compute( );
  lastRef.current = { deps, value };
  return value;
};
/* eslint-enable react-hooks/refs */

export default useMemoWhileFocused;
