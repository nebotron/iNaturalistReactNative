import { AppState, NativeModules } from "react-native";
import type { PerformanceEntry } from "react-native-performance";
import performance from "react-native-performance";
import changedDisplaySettings from "sharedHelpers/changedDisplaySettings";
import { log } from "sharedHelpers/logger";
import { markSlowSpan } from "sharedHelpers/powerProfile";
import { overriddenTunablesSummary } from "sharedHelpers/tunableParams";

const logger = log.extend( "startupPerformanceTracker" );

// Whether iOS is slowing the phone down, which a slow launch may be down to
// rather than the build. Null where it can't be read, as on Android.
const { ImageCropper } = NativeModules as {
  ImageCropper?: {
    throttlingState?: ( ) => Promise<{ lowPowerMode: boolean; thermalState: string }>;
  };
};
const readThrottling = async ( ) => {
  const state = await ImageCropper?.throttlingState?.( ).catch( ( ) => null );
  return {
    lowPowerMode: state?.lowPowerMode ?? null,
    thermalState: state?.thermalState ?? null,
  };
};

export interface ScreenMeta {
  targetScreen: "MyObservations" | "OnboardingCarousel";
  loggedIn: boolean;
}

const getMark = ( name: string ): PerformanceEntry | undefined => (
  performance.getEntriesByName( name, "react-native-mark" )[0]
);

class StartupPerformanceTracker {
  private emitted: boolean;

  // screenInteractiveMs is performance.now() at the (idle-scheduled) emit time
  // minus native launch. requestIdleCallback does not run while backgrounded,
  // so if the app was ever backgrounded before we emit, that elapsed time folds
  // in hours of background/idle time and the value is meaningless. Track it so
  // we can report "NA" instead of polluting the metric.
  private backgroundedSinceLaunch: boolean;

  constructor( ) {
    this.emitted = false;
    this.backgroundedSinceLaunch = false;
    AppState.addEventListener( "change", state => {
      if ( state === "background" ) { this.backgroundedSinceLaunch = true; }
    } );
  }

  // Called from our target landing screen requestIdleCallback handlers. The emitted flag
  // ensures only the first call per cold start is logged, preventing repeated focus
  // events/warm starts from re-firing it.
  emitStartupTTI( metaData: ScreenMeta ): void {
    if ( this.emitted ) { return; }
    this.emitted = true;

    try {
      const nativeLaunchStart = getMark( "nativeLaunchStart" );
      const nativeLaunchEnd = getMark( "nativeLaunchEnd" );
      const runJsBundleStart = getMark( "runJsBundleStart" );
      const runJsBundleEnd = getMark( "runJsBundleEnd" );
      const contentAppeared = getMark( "contentAppeared" );

      // All elapsed times are relative to nativeLaunchStart so they form a
      // directly comparable timeline. "NA" if the native mark is unavailable
      const originMs = nativeLaunchStart?.startTime;

      const nativeLaunchMs = ( nativeLaunchStart && nativeLaunchEnd )
        ? Math.round( nativeLaunchEnd.startTime - nativeLaunchStart.startTime )
        : "NA";

      const jsBundleLoadedMs = ( runJsBundleStart && runJsBundleEnd )
        ? Math.round( runJsBundleEnd.startTime - runJsBundleStart.startTime )
        : "NA";

      const contentAppearedMs = ( contentAppeared && originMs !== undefined )
        ? Math.round( contentAppeared.startTime - originMs )
        : "NA";

      // performance.now() is in the same time domain as the native marks
      // (ms since performance.timeOrigin ≈ native launch). Only meaningful for
      // an uninterrupted foreground cold start — see backgroundedSinceLaunch.
      // The background flag misses "inactive" gaps (screen lock, Control
      // Center, a call banner) that don't emit a "background" event yet still
      // stall requestIdleCallback, folding minutes/hours of idle into the
      // value. A real cold start reaches interactive in a few seconds, so
      // clamp implausible values to "NA" rather than pollute the metric.
      const MAX_PLAUSIBLE_INTERACTIVE_MS = 60_000;
      const rawInteractiveMs = originMs !== undefined
        ? Math.round( performance.now() - originMs )
        : undefined;
      const screenInteractiveMs = (
        rawInteractiveMs !== undefined
        && !this.backgroundedSinceLaunch
        && rawInteractiveMs <= MAX_PLAUSIBLE_INTERACTIVE_MS
      )
        ? rawInteractiveMs
        : "NA";
      // Content is up in ~0.3 s but this took a median of 2.1 s, and startup
      // tasks block for only 0.05-0.09 s of it (Dec 26-29). The CPU profiler
      // names the JS that ran meanwhile, in perf_transition_js, or shows that
      // little did.
      if ( screenInteractiveMs !== "NA" ) {
        markSlowSpan( `launch > ${metaData.targetScreen}`, screenInteractiveMs );
      }

      const extra = {
        screenInteractiveMs,
        contentAppearedMs,
        jsBundleLoadedMs,
        nativeLaunchMs,
        startType: "cold",
        targetScreen: metaData.targetScreen,
        loggedIn: metaData.loggedIn,
        tunableOverrides: overriddenTunablesSummary( ),
        displaySettings: changedDisplaySettings( ),
      };
      readThrottling( ).then( throttling => {
        logger.infoWithExtra( "startup_tti", { ...extra, ...throttling } );
      } );
    } catch ( e ) {
      logger.error( "startup_tti collection failed", e );
    }
  }
}

const startupPerformanceTracker = new StartupPerformanceTracker( );
export default startupPerformanceTracker;
