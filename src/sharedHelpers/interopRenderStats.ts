import { AppState } from "react-native";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "interopRenderStats" );

// Renders through NativeWind's interop (react-native-css-interop), by
// component and className, as one perf_interop line at most every
// SUMMARY_INTERVAL_MS and on backgrounding. Young-generation GC is 75% of JS
// samples (68 profiles, Dec 3-6), the interop is in 17% of them and allocates
// about a third of what GC can trace to a caller, but the profiles can't say
// which components. Says whether converting the hottest classNames to
// StyleSheet, or skipping the interop for elements without a className, would
// pay. Called from the patch in
// patches/react-native-css-interop+0.2.6.patch. Elements with no className
// (43% of these renders, Dec 5-9) now skip the interop there, so they show up
// here only when a style prop carries one remapProps made.
const SUMMARY_INTERVAL_MS = 10 * 60 * 1000;
const TOP = 20;
// classNames kept apart per component; the rest are counted as OTHER
const MAX_CLASS_NAMES = 50;
const OTHER = "(other)";
const NO_CLASS_NAME = "";

interface InteropConfig { source: string }
type Props = Record<string, unknown> | null | undefined;

// Per component, renders by className. Keyed by the className string the
// element already has, so counting a render allocates nothing once seen.
let counts = new Map<unknown, Map<string, number>>( );
let windowStart = Date.now( );

const classNameOf = ( configs: InteropConfig[], props: Props ): string => {
  if ( !props ) return NO_CLASS_NAME;
  for ( let i = 0; i < configs.length; i += 1 ) {
    const value = props[configs[i].source];
    if ( typeof value === "string" && value ) return value;
  }
  return NO_CLASS_NAME;
};

const nameOf = ( component: unknown ): string => {
  const { displayName, name } = ( component ?? {} ) as { displayName?: string; name?: string };
  return displayName || name || "unknown";
};

export const flushInteropRenderStats = ( now = Date.now( ) ) => {
  const windowSec = Math.round( ( now - windowStart ) / 1000 );
  windowStart = now;
  if ( counts.size === 0 ) return;
  let renders = 0;
  let withoutClassName = 0;
  const byComponent: [string, number][] = [];
  const byClassName: [string, number][] = [];
  counts.forEach( ( classNames, component ) => {
    const name = nameOf( component );
    let componentRenders = 0;
    classNames.forEach( ( n, className ) => {
      componentRenders += n;
      if ( className === NO_CLASS_NAME ) withoutClassName += n;
      byClassName.push( [`${name} ${className || "-"}`.slice( 0, 120 ), n] );
    } );
    renders += componentRenders;
    byComponent.push( [name, componentRenders] );
  } );
  const top = ( entries: [string, number][] ) => JSON.stringify( Object.fromEntries(
    entries.sort( ( a, b ) => b[1] - a[1] ).slice( 0, TOP ),
  ) );
  logger.infoWithExtra( "perf_interop", {
    windowSec,
    renders,
    withoutClassName,
    byComponent: top( byComponent ),
    byClassName: top( byClassName ),
  } );
  counts = new Map( );
};

export const recordInteropRender = (
  component: unknown,
  configs: InteropConfig[],
  props: Props,
  now = Date.now( ),
) => {
  let classNames = counts.get( component );
  if ( !classNames ) {
    classNames = new Map( );
    counts.set( component, classNames );
  }
  let className = classNameOf( configs, props );
  if ( !classNames.has( className ) && classNames.size >= MAX_CLASS_NAMES ) className = OTHER;
  classNames.set( className, ( classNames.get( className ) ?? 0 ) + 1 );
  if ( now - windowStart >= SUMMARY_INTERVAL_MS ) flushInteropRenderStats( now );
};

export const startInteropRenderStats = ( ) => {
  windowStart = Date.now( );
  ( global as { __inatInteropRender?: typeof recordInteropRender } )
    .__inatInteropRender = ( component, configs, props ) => recordInteropRender(
      component,
      configs,
      props,
    );
  // Backgrounding may be the last chance before the process is killed
  AppState.addEventListener( "change", state => {
    if ( state === "background" ) flushInteropRenderStats( );
  } );
};
