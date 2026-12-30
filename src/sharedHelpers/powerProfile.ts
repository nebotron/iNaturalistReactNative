import { NativeModules } from "react-native";

// Tells iOS which screen is in front, so the daily MetricKit report splits the
// app's CPU time and disk writes by screen ("metrickit_signpost" in the app
// log). See ios/iNaturalistReactNative/PowerProfile.h. A no-op on Android,
// which has no such module.
interface PowerProfileModule {
  setScreen: ( screen: string ) => void;
  setActivity?: ( activity: string, active: boolean ) => void;
  markSlowSpan?: ( label: string, ms: number ) => void;
}

const powerProfile = ( NativeModules as {
  PowerProfile?: PowerProfileModule;
} ).PowerProfile;

let currentScreen: string | undefined;
// The view last shown on a screen that has several, and what to report for it
let currentView: { screen: string; name: string } | undefined;

const reportScreen = ( ) => {
  if ( !currentScreen ) return;
  powerProfile?.setScreen( currentView?.screen === currentScreen
    ? currentView.name
    : currentScreen );
};

const setPowerProfileScreen = ( screen: string | undefined ) => {
  if ( !screen ) return;
  currentScreen = screen;
  reportScreen( );
};

// Splits a screen with several views (Explore) into one name per view, such as
// "Explore.identify", used while that screen is in front. Navigation reports
// the screen after the screen's own effects run, so the view is kept until then.
export const setPowerProfileView = ( screen: string, name: string ) => {
  currentView = { screen, name };
  if ( currentScreen === screen ) reportScreen( );
};

// An activity's interval overlaps the screen's, and MetricKit reports its own
// figures for it, so work that runs whatever screen is in front (the USB card
// offload, which wrote gigabytes while My Observations or the crop editor was
// open) isn't charged to that screen alone.
export const setPowerProfileActivity = ( activity: string, active: boolean ) => {
  powerProfile?.setActivity?.( activity, active );
};

// A wait that just ended, `ms` long: the CPU profiler reports the JS samples
// taken during it under `label` ("perf_transition_js" in the app log), since
// its regular summaries fold a minute of samples together. iOS release
// builds only.
export const markSlowSpan = ( label: string, ms: number ) => {
  powerProfile?.markSlowSpan?.( label, ms );
};

export default setPowerProfileScreen;
