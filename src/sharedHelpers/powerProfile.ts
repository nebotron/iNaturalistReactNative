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

const setPowerProfileScreen = ( screen: string | undefined ) => {
  if ( screen ) powerProfile?.setScreen( screen );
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
