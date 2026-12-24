import { NativeModules, Platform } from "react-native";

// Matches the identifiers in Info.plist's BGTaskSchedulerPermittedIdentifiers
type ContinuedTaskName = "usbimport" | "upload";

interface ContinuedTaskModule {
  begin: (
    name: ContinuedTaskName,
    title: string,
    subtitle: string,
    total: number,
  ) => Promise<boolean>;
  update: (
    name: ContinuedTaskName,
    completed: number,
    total: number,
    subtitle: string,
  ) => Promise<boolean>;
  end: ( name: ContinuedTaskName, success: boolean ) => void;
}

const nativeModule = Platform.OS === "ios"
  ? ( NativeModules as { ContinuedTask?: ContinuedTaskModule } ).ContinuedTask
  : undefined;

// Keeps the app running at full speed in the background (iOS 26's
// continued-processing task; see ContinuedTask.h), with its progress in system
// UI. Resolves false where that isn't available, leaving the work on the
// shared background task alone. Must be called while the app is foregrounded.
export const beginContinuedTask = async (
  name: ContinuedTaskName,
  title: string,
  subtitle: string,
  total: number,
): Promise<boolean> => (
  await nativeModule?.begin( name, title, subtitle, total ).catch( ( ) => false )
) ?? false;

// Resolves true once the system or the user has ended the task
export const updateContinuedTask = async (
  name: ContinuedTaskName,
  completed: number,
  total: number,
  subtitle: string,
): Promise<boolean> => (
  await nativeModule?.update( name, completed, total, subtitle ).catch( ( ) => false )
) ?? false;

export const endContinuedTask = ( name: ContinuedTaskName, success: boolean ) => {
  nativeModule?.end( name, success );
};
