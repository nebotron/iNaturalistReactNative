import { initialExploreState } from "providers/ExploreContext";
import type { ExploreGridOverlays, LayoutSlice } from "stores/createLayoutSlice";
import createLayoutSlice from "stores/createLayoutSlice";
import useStore, { zustandStorage } from "stores/useStore";
import { createStore } from "zustand/vanilla";

type Settings = Record<string, string | number | boolean | null | undefined>;

// The stored map/grid/list layouts, and what each is until it's changed
const DEFAULT_LAYOUTS = {
  exploreV2ObservationsLayout: "map",
  hotspotExploreObservationsLayout: "map",
  myObservationsLayout: "grid",
};

const prefixed = ( prefix: string, settings: object ): Settings => Object.fromEntries(
  Object.entries( settings ).map( ( [key, value] ) => [`${prefix}.${key}`, value] ),
);

// Settings only: nothing here may name a place, a species or a person, since
// the log can be read by anyone.
const layoutSettings = (
  layout: LayoutSlice["layout"],
  // What the overlays of Explore opened from a hotspot follow until changed
  exploreGridOverlays: ExploreGridOverlays,
): Settings => ( {
  isDefaultMode: layout.isDefaultMode,
  screenAfterPhotoEvidence: layout.screenAfterPhotoEvidence,
  isAllAddObsOptionsMode: layout.isAllAddObsOptionsMode,
  isPhotoLibraryAddObsMode: layout.isPhotoLibraryAddObsMode,
  mapType: layout.mapType,
  isPredictedRangeShown: layout.isPredictedRangeShown,
  isHotspotHeatmapShown: layout.isHotspotHeatmapShown,
  exploreObserversSortBy: layout.exploreObserversSortBy,
  exploreLifeListSortBy: layout.exploreLifeListSortBy,
  groupPhotosByTaxon: layout.groupPhotosByTaxon,
  usbDeleteAfterImport: layout.usbDeleteAfterImport,
  // How many, not what they are
  gearNicknames: Object.keys( layout.gearNicknames.camera ).length
    + Object.keys( layout.gearNicknames.lens ).length,
  ...prefixed( "hotspots", layout.hotspotSettings ),
  ...prefixed( "exploreGrid", layout.exploreGridOverlays ),
  ...prefixed( "myObsGrid", layout.myObsGridOverlays ),
  ...prefixed( "hotspotLinkGrid", layout.hotspotGridOverlays ?? exploreGridOverlays ),
  ...prefixed( "hotspotLink", layout.hotspotLinkView ),
} );

// "key=value,..." for every display setting set away from its default, or
// "none". Logged with startup_tti, so options no one uses can be removed. My
// Observations' sort isn't here: it starts over at each launch.
const changedDisplaySettings = ( ): string => {
  const { layout, lastExploreSearch } = useStore.getState( );
  // Not useStore.getInitialState( ): loading the saved state writes into it
  const { layout: defaultLayout } = createStore<LayoutSlice>( )( createLayoutSlice ).getState( );
  const current: Settings = {
    ...layoutSettings( layout, layout.exploreGridOverlays ),
    exploreSortBy: lastExploreSearch?.sortBy ?? initialExploreState.sortBy,
    exploreSpeciesSortBy: lastExploreSearch?.speciesSortBy ?? initialExploreState.speciesSortBy,
    ...Object.fromEntries( Object.entries( DEFAULT_LAYOUTS ).map(
      ( [key, byDefault] ) => [key, zustandStorage.getItem( key ) as string | null ?? byDefault],
    ) ),
  };
  const defaults: Settings = {
    ...layoutSettings( defaultLayout, layout.exploreGridOverlays ),
    exploreSortBy: initialExploreState.sortBy,
    exploreSpeciesSortBy: initialExploreState.speciesSortBy,
    ...DEFAULT_LAYOUTS,
  };
  return Object.keys( current )
    // An overlay missing from older saved settings is off
    .filter( key => ( current[key] ?? false ) !== ( defaults[key] ?? false ) )
    .map( key => `${key}=${current[key]}` )
    .join( "," ) || "none";
};

export default changedDisplaySettings;
