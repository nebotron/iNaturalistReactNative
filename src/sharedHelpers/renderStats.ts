import { AppState } from "react-native";
import { log } from "sharedHelpers/logger";
import { memoryScreen } from "sharedHelpers/memoryWatermark";
import { setCommitListener } from "sharedHelpers/reactCommitHook";

const logger = log.extend( "renderStats" );

// What sets off React's updates, and how much each renders, as one perf_render
// line at most every SUMMARY_INTERVAL_MS and on backgrounding. React's work is
// about 62% of JS samples (Dec 26-31), but its stacks hold only React itself,
// not which component's state changed.
//
// Every update is counted by screen. One in SAMPLE_EVERY is walked, as React
// DevTools does, following only what the update touched: the
// topmost component that rendered is what set it off, and is charged with all
// that rendered or was mounted under it, readers of a context it provides too.
const SUMMARY_INTERVAL_MS = 10 * 60 * 1000;
const SAMPLE_EVERY = 10;
// Walking a whole new screen would add to the slow update it's measuring
const MAX_FIBERS = 2000;
const TOP_STARTERS = 15;
const TOP_SCREENS = 8;

// The parts of React's fibers read here (ReactFiber.js, React 19.2)
interface Fiber {
  tag: number;
  type: unknown;
  flags: number;
  alternate: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
  return: Fiber | null;
}
// Function, class, forwardRef and simple memo components
const COMPONENT_TAGS = new Set( [0, 1, 11, 15] );
// Set on a component's fiber when an update ran it
const PERFORMED_WORK = 1;

interface Starter {
  // Updates it set off, of those walked
  n: number;
  rendered: number;
  mounted: number;
}

const emptyWindow = ( ) => ( {
  start: Date.now( ),
  walked: 0,
  // Stopped at MAX_FIBERS, so more rendered than was counted
  cutShort: 0,
  walkMs: 0,
  updatesByScreen: {} as Record<string, number>,
  starters: new Map<string, Starter>( ),
} );
let current = emptyWindow( );
let updates = 0;

const nameOf = ( type: unknown ): string | undefined => {
  const component = type as {
    displayName?: string;
    name?: string;
    render?: { displayName?: string; name?: string };
  } | null;
  return component?.displayName
    || component?.name
    || component?.render?.displayName
    || component?.render?.name
    || undefined;
};

// With the closest named component above it, since many are a shared one such
// as a pressable
const describe = ( fiber: Fiber ) => {
  const name = nameOf( fiber.type ) ?? "unnamed";
  let parent = fiber.return;
  while ( parent ) {
    const parentName = COMPONENT_TAGS.has( parent.tag ) && nameOf( parent.type );
    if ( parentName && parentName !== name ) return `${parentName} > ${name}`;
    parent = parent.return;
  }
  return name;
};

const walk = ( root: Fiber ) => {
  const stack: { fiber: Fiber; starter: Starter | null; mounting: boolean }[] = [];
  const pushChildren = ( parent: Fiber, starter: Starter | null, mounting: boolean ) => {
    for ( let fiber = parent.child; fiber; fiber = fiber.sibling ) {
      stack.push( { fiber, starter, mounting } );
    }
  };
  pushChildren( root, null, false );
  let visited = 0;
  while ( stack.length > 0 ) {
    if ( visited >= MAX_FIBERS ) {
      current.cutShort += 1;
      return;
    }
    visited += 1;
    const { fiber, starter, mounting } = stack.pop( ) as typeof stack[number];
    const before = fiber.alternate;
    const isNew = mounting || !before;
    let startedBy = starter;
    if ( COMPONENT_TAGS.has( fiber.tag ) ) {
      if ( isNew ) {
        if ( starter ) starter.mounted += 1;
      } else if ( fiber.flags % 2 === PERFORMED_WORK ) {
        if ( !startedBy ) {
          const name = describe( fiber );
          startedBy = current.starters.get( name ) ?? {
            n: 0, rendered: 0, mounted: 0,
          };
          current.starters.set( name, startedBy );
          startedBy.n += 1;
        }
        startedBy.rendered += 1;
      }
    }
    // React reuses the children of a subtree the update didn't touch. What's new
    // without a starter is the app's first render.
    if ( isNew
      ? startedBy
      : fiber.child !== before?.child ) pushChildren( fiber, startedBy, isNew );
  }
};

export const flushRenderStats = ( ) => {
  // Too few updates to have walked one: they go in the next line
  if ( current.walked === 0 ) return;
  const {
    start, walked, cutShort, walkMs, updatesByScreen, starters,
  } = current;
  current = emptyWindow( );
  const top = [...starters.entries( )]
    .sort( ( [, a], [, b] ) => ( b.rendered + b.mounted ) - ( a.rendered + a.mounted ) )
    .slice( 0, TOP_STARTERS );
  logger.infoWithExtra( "perf_render", {
    windowSec: Math.round( ( Date.now( ) - start ) / 1000 ),
    updatesByScreen: JSON.stringify( Object.fromEntries(
      Object.entries( updatesByScreen ).sort( ( a, b ) => b[1] - a[1] ).slice( 0, TOP_SCREENS ),
    ) ),
    walked,
    cutShort,
    walkMs: Math.round( walkMs ),
    starters: JSON.stringify( Object.fromEntries( top ) ),
  } );
};

const noteCommit = ( root: unknown ) => {
  const screen = memoryScreen( );
  current.updatesByScreen[screen] = ( current.updatesByScreen[screen] ?? 0 ) + 1;
  updates += 1;
  if ( updates % SAMPLE_EVERY === 0 ) {
    const startedAt = performance.now( );
    current.walked += 1;
    walk( ( root as { current: Fiber } ).current );
    current.walkMs += performance.now( ) - startedAt;
  }
  if ( Date.now( ) - current.start >= SUMMARY_INTERVAL_MS ) flushRenderStats( );
};

export const startRenderStats = ( ) => {
  setCommitListener( noteCommit );
  // Backgrounding may be the last chance before the process is killed
  AppState.addEventListener( "change", state => {
    if ( state === "background" ) flushRenderStats( );
  } );
};
