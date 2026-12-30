import { MMKV } from "react-native-mmkv";

// Hard-coded constants the user can override from Settings > Tunable
// Parameters. Values are read once when the module that uses them loads, so
// overrides take effect after the app restarts. Kept in their own MMKV
// instance so signing out (which clears the main store) doesn't reset them.

export type TunableSection =
  | "ai"
  | "audio"
  | "location"
  | "uploads"
  | "storage"
  | "usb"
  | "explore";

interface TunableDefinition {
  section: TunableSection;
  default: number;
  min: number;
  max: number;
  integer?: boolean;
}

const def = (
  section: TunableSection,
  defaultValue: number,
  min: number,
  max: number,
  integer = true,
): TunableDefinition => ( {
  section, default: defaultValue, min, max, integer,
} );

export const TUNABLE_PARAMS = {
  subjectCropFrameFraction: def( "ai", 0.8, 0.1, 1, false ),

  audioIdDimAfterSeconds: def( "audio", 10, 1, 600 ),
  audioIdNewCallGapSeconds: def( "audio", 3, 0.5, 60, false ),
  audioIdRecentObsDays: def( "audio", 30, 0, 365 ),
  audioIdBirdGeoThreshold: def( "audio", 0.03, 0, 1, false ),
  audioIdNonBirdGeoThreshold: def( "audio", 0.0003, 0, 1, false ),
  audioIdCallPeakRange: def( "audio", 2, 0, 20, false ),
  audioIdCallGapSeconds: def( "audio", 2, 0, 15, false ),
  audioIdCallPaddingBins: def( "audio", 1, 0, 45 ),

  targetLocationAccuracyM: def( "location", 10, 1, 1000 ),
  locationHistoryDistanceM: def( "location", 50, 1, 10000 ),

  uploadMaxRetries: def( "uploads", 3, 0, 10 ),
  importSectionGapMinutes: def( "uploads", 5, 0.1, 1440, false ),
  importMaxSectionSize: def( "uploads", 100, 2, 1000 ),

  remoteImageCacheMb: def( "storage", 500, 10, 10000 ),
  cropPreloadAhead: def( "storage", 10, 0, 100 ),

  usbStagingRetentionDays: def( "usb", 3, 0, 365, false ),

  placeSearchMaxSuggestions: def( "explore", 5, 1, 20 ),
  identifyPhotoPrefetchAhead: def( "explore", 10, 0, 30 ),
} satisfies Record<string, TunableDefinition>;

export type TunableKey = keyof typeof TUNABLE_PARAMS;

const storage = new MMKV( { id: "tunable-params" } );

const readOverride = ( key: TunableKey ): number | undefined => storage.getNumber( key );

const clampTunable = ( key: TunableKey, value: number ) => {
  const { min, max, integer } = TUNABLE_PARAMS[key] as TunableDefinition;
  const clamped = Math.min( max, Math.max( min, value ) );
  return integer
    ? Math.round( clamped )
    : clamped;
};

export const getTunable = ( key: TunableKey ): number => {
  const override = readOverride( key );
  return override === undefined || !Number.isFinite( override )
    ? TUNABLE_PARAMS[key].default
    : clampTunable( key, override );
};

export const setTunable = ( key: TunableKey, value: number ) => {
  const clamped = clampTunable( key, value );
  // Entering the default value is the same as clearing the override
  if ( clamped === TUNABLE_PARAMS[key].default ) {
    storage.delete( key );
  } else {
    storage.set( key, clamped );
  }
};

export const resetTunable = ( key: TunableKey ) => storage.delete( key );

export const resetAllTunables = ( ) => storage.clearAll( );

export const isTunableOverridden = ( key: TunableKey ) => (
  getTunable( key ) !== TUNABLE_PARAMS[key].default
);

// "key=value,..." for every tunable set away from its default, or "none".
// Logged with startup_tti, so a tunable no one changes can become a constant.
export const overriddenTunablesSummary = ( ): string => (
  ( Object.keys( TUNABLE_PARAMS ) as TunableKey[] )
    .filter( isTunableOverridden )
    .map( key => `${key}=${getTunable( key )}` )
    .join( "," ) || "none"
);
