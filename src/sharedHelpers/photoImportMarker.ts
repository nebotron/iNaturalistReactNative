import { MMKV } from "react-native-mmkv";

// A breadcrumb that outlives the process, so a gallery import the app never
// came back from can be reported on the next launch.
//
// `photo_import_stalled` fires once, after 30s with no photo landing, and says
// how far the import had got by then — but it cannot say whether the import then
// wedged or the app died holding it. Every log line is a network POST, so a run
// that dies takes its last lines with it. These are MMKV writes, not log lines:
// they survive the death that is the thing being measured. Same pattern as the
// USB offload's marker (usbStorage.ts), which settled the same question there.
const store = new MMKV( { id: "photo-import" } );

const IMPORT_IN_PROGRESS_KEY = "importInProgress";

interface PhotoImportMarker {
  selected: number;
  settled: number;
  failed: number;
  startedAt: number;
}

export const markPhotoImportStarted = ( selected: number ) => {
  store.set( IMPORT_IN_PROGRESS_KEY, JSON.stringify( {
    selected,
    settled: 0,
    failed: 0,
    startedAt: Date.now( ),
  } ) );
};

export const updatePhotoImportProgress = ( settled: number, failed: number ) => {
  const raw = store.getString( IMPORT_IN_PROGRESS_KEY );
  if ( !raw ) return;
  store.set( IMPORT_IN_PROGRESS_KEY, JSON.stringify( {
    ...JSON.parse( raw ),
    settled,
    failed,
  } ) );
};

export const clearPhotoImportMarker = ( ) => store.delete( IMPORT_IN_PROGRESS_KEY );

// The marker left by an import that never finished, or null. Reading it clears
// it, so one abandoned import is reported once.
export const takeUnfinishedPhotoImport = ( ): PhotoImportMarker | null => {
  const raw = store.getString( IMPORT_IN_PROGRESS_KEY );
  if ( !raw ) return null;
  store.delete( IMPORT_IN_PROGRESS_KEY );
  try {
    return JSON.parse( raw ) as PhotoImportMarker;
  } catch {
    return null;
  }
};
