import { NativeModules } from "react-native";

// Keeps uploads running after the user leaves the app: iOS 26's
// continued-processing task, with progress in system UI
// (ios/iNaturalistReactNative/BackgroundUploads.m). Elsewhere, and on older
// iOS, these do nothing and uploads keep only the shared ~30 s background
// task (backgroundExecution.ts).
interface BackgroundUploadsModule {
  begin: ( title: string, subtitle: string, total: number ) => Promise<boolean>;
  update: (
    completed: number,
    total: number,
    subtitle: string,
  ) => Promise<{ expired: boolean }>;
  end: ( success: boolean ) => void;
}

const backgroundUploads = ( NativeModules as {
  BackgroundUploads?: BackgroundUploadsModule;
} ).BackgroundUploads;

// Resolves whether the system granted the task. Must be called while the app
// is in the foreground.
export const beginContinuedUploads = (
  title: string,
  subtitle: string,
  total: number,
): Promise<boolean> => backgroundUploads?.begin( title, subtitle, total )
  .catch( ( ) => false ) ?? Promise.resolve( false );

// Resolves true once the system or the user has ended the task
export const updateContinuedUploads = async (
  completed: number,
  total: number,
  subtitle: string,
): Promise<boolean> => {
  const result = await backgroundUploads?.update( completed, total, subtitle )
    .catch( ( ) => null );
  return !!result?.expired;
};

export const endContinuedUploads = ( success: boolean ) => {
  backgroundUploads?.end( success );
};
