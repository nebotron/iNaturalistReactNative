import { OBSERVATIONS_TAB } from "appConstants/tabs";
import type { ExploreTab } from "providers/ExploreContext";
import type { GearKind, GearNicknames } from "sharedHelpers/gearNicknames";
import type { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import type { SPECIES_SORT } from "sharedHelpers/speciesSort";
import type { StateCreator } from "zustand";

export enum OBS_DETAILS_TAB {
  ACTIVITY = "ACTIVITY",
  DETAILS = "DETAILS"
}

export enum SCREEN_AFTER_PHOTO_EVIDENCE {
  SUGGESTIONS = "Suggestions",
  OBS_EDIT = "ObsEdit",
  MATCH = "Match"
}

export enum MAP_TYPES {
  STANDARD = "standard",
  HYBRID = "hybrid",
}

// What Wildlife Hotspots suggests stops from
export type HotspotMode =
  // Species recorded there
  | "none"
  // Those, and species a model predicts there
  | "model";

export interface HotspotSettings {
  hotspotMode: HotspotMode;
  hotspotClusterRadiusKm: number;
  hotspotObsPerPage: number;
  hotspotParkingMinutes: number;
  hotspotBboxPaddingKm: number;
}

// Configured only from the gear button on the Wildlife Hotspots map
export const DEFAULT_HOTSPOT_SETTINGS: HotspotSettings = {
  hotspotMode: "none",
  hotspotClusterRadiusKm: 1.5,
  hotspotObsPerPage: 200,
  hotspotParkingMinutes: 5,
  hotspotBboxPaddingKm: 80,
};

export interface ExploreGridOverlays {
  commonName: boolean;
  scientificName: boolean;
  location: boolean;
  dateTime: boolean;
  faveButton: boolean;
  faveCount: boolean;
  camera?: boolean;
  lens?: boolean;
  focalLength?: boolean;
  aperture?: boolean;
  shutterSpeed?: boolean;
  iso?: boolean;
  focusDistance?: boolean;
}

// What observations/observers can order by
export type ObserversSort = "observation_count" | "species_count";

// What the Explore life list can order by. Rarity is the species' total
// observations on all of iNaturalist.
export type LifeListSort = "date_added_newest" | "date_added_oldest" | "rarest" | "most_common";

// The crop log's tabs
export type CropLogSort = "recent" | "leastLikely";

// View and sort for Explore opened from a link on the Hotspots view, kept so
// every hotspot link opens the same way. Sorts are null until changed there,
// falling back to the Explore search's.
interface HotspotLinkView {
  activeTab: ExploreTab;
  sortBy: OBSERVATIONS_SORT | null;
  speciesSortBy: SPECIES_SORT | null;
}

interface AICameraSettings {
  macroMode: boolean;
  flash: "on" | "off";
  cameraPosition: "front" | "back";
  locationDisabled: boolean;
}

const MAX_RECENT_TAXA = 10;

// A stop on the Wildlife Hotspots route, as kept across visits to the screen
export interface HotspotStop {
  id: string;
  text: string;
  point: { latitude: number; longitude: number } | null;
  // Set when the stop was added from a hotspot card
  fromHotspot?: boolean;
  // The middle of that hotspot's observations, wherever the stop is dragged
  hotspotCenter?: { latitude: number; longitude: number };
}

export interface LayoutSlice {
  isAdvancedUser: boolean;
  obsDetailsTab: OBS_DETAILS_TAB;
  setObsDetailsTab: ( obsDetailsTab: OBS_DETAILS_TAB ) => void;
  loggedInWhileInDefaultMode: boolean | undefined;
  setLoggedInWhileInDefaultMode: ( loggedInWhileInDefaultMode: boolean ) => void;
  layout: {
    isDefaultMode: boolean;
    setIsDefaultMode: ( isDefaultMode: boolean ) => void;
    isAdvancedSuggestionsMode: null;
    screenAfterPhotoEvidence: SCREEN_AFTER_PHOTO_EVIDENCE;
    setScreenAfterPhotoEvidence: ( screenAfterPhotoEvidence: SCREEN_AFTER_PHOTO_EVIDENCE ) => void;
    isAllAddObsOptionsMode: boolean;
    setIsAllAddObsOptionsMode: ( isAllAddObsOptionsMode: boolean ) => void;
    isPhotoLibraryAddObsMode: boolean;
    setIsPhotoLibraryAddObsMode: ( ) => void;
    shownOnce: object;
    setShownOnce: ( key: string ) => void;
    resetShownOnce: ( ) => void;
    loginBannerDismissed: boolean;
    setLoginBannerDismissed: ( ) => void;
    advancedModeBannerDismissed: boolean;
    setAdvancedModeBannerDismissed: ( ) => void;
    justFinishedSignup: boolean;
    setJustFinishedSignup: ( justFinishedSignup: boolean ) => void;
    dismissedAnnouncementIds: string[];
    dismissLoggedOutAnnouncement: ( id: string ) => void;
    clearLoggedOutAnnouncements: ( ) => void;
    debugModeEnabled: boolean;
    toggleDebugMode: ( ) => void;
    mapType: MAP_TYPES;
    setMapType: ( mapType: MAP_TYPES ) => void;
    // Shades a species' predicted range on its map. Was showPredictedRange, on by
    // default, which every install has saved whether or not it was ever changed.
    isPredictedRangeShown: boolean;
    setIsPredictedRangeShown: ( isPredictedRangeShown: boolean ) => void;
    exploreObserversSortBy: ObserversSort;
    setExploreObserversSortBy: ( sortBy: ObserversSort ) => void;
    groupPhotosByTaxon: boolean;
    setGroupPhotosByTaxon: ( groupPhotosByTaxon: boolean ) => void;
    exploreLifeListSortBy: LifeListSort;
    setExploreLifeListSortBy: ( sortBy: LifeListSort ) => void;
    cropLogSort: CropLogSort;
    setCropLogSort: ( sort: CropLogSort ) => void;
    usbDeleteAfterImport: boolean;
    setUsbDeleteAfterImport: ( usbDeleteAfterImport: boolean ) => void;
    gearNicknames: GearNicknames;
    setGearNickname: ( kind: GearKind, name: string, nickname: string ) => void;
    hotspotSettings: HotspotSettings;
    setHotspotSetting: <K extends keyof HotspotSettings>(
      key: K,
      value: HotspotSettings[K],
    ) => void;
    isHotspotHeatmapShown: boolean;
    setIsHotspotHeatmapShown: ( isShown: boolean ) => void;
    exploreGridOverlays: ExploreGridOverlays;
    setExploreGridOverlay: ( key: keyof ExploreGridOverlays, value: boolean ) => void;
    hotspotGridOverlays: ExploreGridOverlays | null;
    setHotspotGridOverlay: ( key: keyof ExploreGridOverlays, value: boolean ) => void;
    hotspotLinkView: HotspotLinkView;
    setHotspotLinkView: ( view: Partial<HotspotLinkView> ) => void;
    myObsGridOverlays: ExploreGridOverlays;
    setMyObsGridOverlay: ( key: keyof ExploreGridOverlays, value: boolean ) => void;
    aiCameraSettings: AICameraSettings;
    setAICameraSetting: <K extends keyof AICameraSettings>(
      key: K,
      value: AICameraSettings[K]
    ) => void;
    recentTaxonIds: number[];
    hotspotStops: HotspotStop[] | null;
    setHotspotStops: ( stops: HotspotStop[] ) => void;
    hotspotSelectedId: string | null;
    setHotspotSelectedId: ( id: string | null ) => void;
    movedHotspots: Record<string, { latitude: number; longitude: number }>;
    moveHotspot: ( id: string, point: { latitude: number; longitude: number } ) => void;
    addRecentTaxonId: ( taxonId: number ) => void;
  };
}

const createLayoutSlice: StateCreator<LayoutSlice> = set => ( {
  // Vestigial un-namespaced values
  isAdvancedUser: false,
  // Values that do not need to be persisted
  obsDetailsTab: OBS_DETAILS_TAB.ACTIVITY,
  setObsDetailsTab: newValue => set( { obsDetailsTab: newValue } ),
  loggedInWhileInDefaultMode: undefined,
  setLoggedInWhileInDefaultMode: newValue => set(
    { loggedInWhileInDefaultMode: newValue },
  ),
  // Please put new stuff in this namespace so they will be saved to disk
  layout: {
    // Controls all all layouts related to default mode
    isDefaultMode: true,
    setIsDefaultMode: newValue => set( state => ( {
      layout: {
        ...state.layout,
        isDefaultMode: newValue,
        // reset to AICamera mode if default mode is toggled on
        // and otherwise, advanced mode default is all options
        isAllAddObsOptionsMode: newValue !== true,
        isPhotoLibraryAddObsMode: false,
        // reset to Match screen if default mode is toggled on
        // and otherwise, advanced mode default is Suggestions
        screenAfterPhotoEvidence: newValue === true
          ? SCREEN_AFTER_PHOTO_EVIDENCE.MATCH
          : SCREEN_AFTER_PHOTO_EVIDENCE.SUGGESTIONS,
      },
    } ) ),
    // leaving isAdvancedSuggestionsMode here for backwards compatibility
    // for anyone who already set ObsEdit, but setting the default value
    // to null so we can remove it in the future
    isAdvancedSuggestionsMode: null,
    screenAfterPhotoEvidence: SCREEN_AFTER_PHOTO_EVIDENCE.MATCH,
    setScreenAfterPhotoEvidence: newScreen => set( state => ( {
      layout: {
        ...state.layout,
        screenAfterPhotoEvidence: newScreen,
        // let's stop using this isAdvancedSuggestionsMode value once users adjust their settings
        // so we can remove it in the future
        isAdvancedSuggestionsMode: null,
      },
    } ) ),
    isAllAddObsOptionsMode: false,
    setIsAllAddObsOptionsMode: newValue => set( state => ( {
      layout: {
        ...state.layout,
        isAllAddObsOptionsMode: newValue,
        isPhotoLibraryAddObsMode: false,
      },
    } ) ),
    // Green button goes straight to the photo importer
    isPhotoLibraryAddObsMode: false,
    setIsPhotoLibraryAddObsMode: ( ) => set( state => ( {
      layout: {
        ...state.layout,
        isAllAddObsOptionsMode: false,
        isPhotoLibraryAddObsMode: true,
      },
    } ) ),
    // State to control pivot cards and other onboarding material being shown only once
    shownOnce: {},
    setShownOnce: key => set( state => ( {
      layout: {
        ...state.layout,
        shownOnce: {
          ...state.layout.shownOnce,
          [key]: true,
        },
      },
    } ) ),
    resetShownOnce: ( ) => set( state => ( {
      layout: {
        ...state.layout,
        shownOnce: {},
      },
    } ) ),
    // State to control login/signup banner being only shown once until dismissed by user
    loginBannerDismissed: false,
    setLoginBannerDismissed: ( ) => set( state => ( {
      layout: {
        ...state.layout,
        loginBannerDismissed: true,
      },
    } ) ),
    // State to control advanced mode banner being only shown once until dismissed by user
    advancedModeBannerDismissed: false,
    setAdvancedModeBannerDismissed: ( ) => set( state => ( {
      layout: {
        ...state.layout,
        advancedModeBannerDismissed: true,
      },
    } ) ),
    // State to control some components that are only supposed to be shown immediately after
    // a user signs up
    justFinishedSignup: false,
    setJustFinishedSignup: newValue => set( state => ( {
      layout: {
        ...state.layout,
        justFinishedSignup: newValue,
      },
    } ) ),
    // State to control dismissed announcementIds for logged-out announcements
    dismissedAnnouncementIds: [],
    dismissLoggedOutAnnouncement: announcementId => set( state => ( {
      layout: {
        ...state.layout,
        dismissedAnnouncementIds:
        state.layout.dismissedAnnouncementIds.includes( announcementId )
          ? state.layout.dismissedAnnouncementIds
          : [...state.layout.dismissedAnnouncementIds, announcementId],
      },
    } ) ),
    clearLoggedOutAnnouncements: ( ) => set( state => ( {
      layout: {
        ...state.layout,
        dismissedAnnouncementIds: [],
      },
    } ) ),
    // State to control debug mode
    debugModeEnabled: false,
    toggleDebugMode: ( ) => set( state => ( {
      layout: {
        ...state.layout,
        debugModeEnabled: !state.layout.debugModeEnabled,
      },
    } ) ),
    // Tab the crop log was last on
    cropLogSort: "recent",
    setCropLogSort: cropLogSort => set( state => ( {
      layout: {
        ...state.layout,
        cropLogSort,
      },
    } ) ),
    // Whether USB import deletes imported photos from the drive
    usbDeleteAfterImport: false,
    setUsbDeleteAfterImport: newValue => set( state => ( {
      layout: {
        ...state.layout,
        usbDeleteAfterImport: newValue,
      },
    } ) ),
    // Nicknames for cameras and lenses, keyed by their EXIF names. An empty
    // nickname removes it.
    gearNicknames: { camera: {}, lens: {} },
    setGearNickname: ( kind, name, nickname ) => set( state => {
      const current = state.layout.gearNicknames;
      const names = { ...current[kind] };
      const trimmed = nickname.trim( );
      if ( trimmed && trimmed !== name ) {
        names[name] = trimmed;
      } else {
        delete names[name];
      }
      return {
        layout: {
          ...state.layout,
          gearNicknames: { ...current, [kind]: names },
        },
      };
    } ),
    // Most recently selected taxa in taxon search, newest first
    recentTaxonIds: [],
    addRecentTaxonId: taxonId => set( state => ( {
      layout: {
        ...state.layout,
        recentTaxonIds: [
          taxonId,
          ...state.layout.recentTaxonIds.filter( id => id !== taxonId ),
        ].slice( 0, MAX_RECENT_TAXA ),
      },
    } ) ),
    // Last selected map layers type for react-native-maps MapView ("standard" or "hybrid")
    mapType: MAP_TYPES.STANDARD,
    setMapType: newMapType => set( state => ( {
      layout: {
        ...state.layout,
        mapType: newMapType,
      },
    } ) ),
    isPredictedRangeShown: false,
    setIsPredictedRangeShown: isPredictedRangeShown => set( state => ( {
      layout: {
        ...state.layout,
        isPredictedRangeShown,
      },
    } ) ),
    // How the Explore observers view is ordered
    exploreObserversSortBy: "observation_count",
    setExploreObserversSortBy: sortBy => set( state => ( {
      layout: {
        ...state.layout,
        exploreObserversSortBy: sortBy,
      },
    } ) ),
    // Whether Group Photos is in taxonomic order rather than newest first
    groupPhotosByTaxon: false,
    setGroupPhotosByTaxon: groupPhotosByTaxon => set( state => ( {
      layout: {
        ...state.layout,
        groupPhotosByTaxon,
      },
    } ) ),
    // How the Explore life list is ordered
    exploreLifeListSortBy: "date_added_newest",
    setExploreLifeListSortBy: sortBy => set( state => ( {
      layout: {
        ...state.layout,
        exploreLifeListSortBy: sortBy,
      },
    } ) ),
    // Wildlife Hotspots settings, edited from the gear button on its map
    // A copy, as loading the saved settings writes them into this object
    hotspotSettings: { ...DEFAULT_HOTSPOT_SETTINGS },
    setHotspotSetting: ( key, value ) => set( state => ( {
      layout: {
        ...state.layout,
        hotspotSettings: { ...state.layout.hotspotSettings, [key]: value },
      },
    } ) ),
    // Apart from hotspotSettings, as a change to those reruns the hotspot search
    isHotspotHeatmapShown: false,
    setIsHotspotHeatmapShown: isShown => set( state => ( {
      layout: {
        ...state.layout,
        isHotspotHeatmapShown: isShown,
      },
    } ) ),
    // AI camera configuration, kept across closing and reopening the camera
    aiCameraSettings: {
      macroMode: false,
      flash: "off",
      cameraPosition: "back",
      locationDisabled: false,
    },
    setAICameraSetting: ( key, value ) => set( state => ( {
      layout: {
        ...state.layout,
        aiCameraSettings: { ...state.layout.aiCameraSettings, [key]: value },
      },
    } ) ),
    // Info overlaid on each photo in the Explore observations grid
    exploreGridOverlays: {
      commonName: true,
      scientificName: false,
      location: false,
      dateTime: false,
      faveButton: false,
      faveCount: false,
      camera: false,
      lens: false,
      focalLength: false,
      aperture: false,
      shutterSpeed: false,
      iso: false,
      focusDistance: false,
    },
    setExploreGridOverlay: ( key, value ) => set( state => ( {
      layout: {
        ...state.layout,
        exploreGridOverlays: { ...state.layout.exploreGridOverlays, [key]: value },
      },
    } ) ),
    // Grid overlays for Explore opened from a hotspot link, kept apart from
    // the Explore tab's. Null until changed there, following the Explore tab's.
    hotspotGridOverlays: null,
    setHotspotGridOverlay: ( key, value ) => set( state => ( {
      layout: {
        ...state.layout,
        hotspotGridOverlays: {
          ...( state.layout.hotspotGridOverlays ?? state.layout.exploreGridOverlays ),
          [key]: value,
        },
      },
    } ) ),
    hotspotLinkView: {
      activeTab: OBSERVATIONS_TAB,
      sortBy: null,
      speciesSortBy: null,
    },
    setHotspotLinkView: view => set( state => ( {
      layout: {
        ...state.layout,
        hotspotLinkView: { ...state.layout.hotspotLinkView, ...view },
      },
    } ) ),
    // Info overlaid on each photo in the Me tab observations grid
    myObsGridOverlays: {
      commonName: true,
      scientificName: false,
      location: false,
      dateTime: false,
      faveButton: true,
      faveCount: false,
    },
    setMyObsGridOverlay: ( key, value ) => set( state => ( {
      layout: {
        ...state.layout,
        myObsGridOverlays: { ...state.layout.myObsGridOverlays, [key]: value },
      },
    } ) ),
    // Recently entered addresses in the Wildlife Hotspots address search,
    // most-recent first. Used to prefill the address dropdown before typing.
    hotspotAddressHistory: [] as {
      place_id: number | string;
      display_name: string;
      lat: string;
      lon: string;
    }[],
    addHotspotAddress: ( address: {
      place_id: number | string;
      display_name: string;
      lat: string;
      lon: string;
    } ) => set( state => ( {
      layout: {
        ...state.layout,
        hotspotAddressHistory: [
          address,
          ...state.layout.hotspotAddressHistory.filter(
            a => a.display_name !== address.display_name,
          ),
        ].slice( 0, 1000 ),
      },
    } ) ),
    // Stops on the Wildlife Hotspots route, restored when the screen reopens.
    // Null until the user has seen the screen.
    hotspotStops: null,
    setHotspotStops: stops => set( state => ( {
      layout: {
        ...state.layout,
        hotspotStops: stops,
      },
    } ) ),
    // Hotspot selected on the Wildlife Hotspots screen, reselected when the
    // screen remounts or its hotspots reload (e.g. back from a hotspot link)
    hotspotSelectedId: null,
    setHotspotSelectedId: id => set( state => ( {
      layout: {
        ...state.layout,
        hotspotSelectedId: id,
      },
    } ) ),
    // Where the user dragged hotspots to on the Wildlife Hotspots map, by
    // hotspot id. Kept like the stops, since a stop can be at a moved hotspot.
    movedHotspots: {},
    moveHotspot: ( id, point ) => set( state => ( {
      layout: {
        ...state.layout,
        movedHotspots: { ...state.layout.movedHotspots, [id]: point },
      },
    } ) ),
    // Last viewport seen by the user in the Explore map
    lastExploreMapRegion: null as {
      latitude: number;
      longitude: number;
      latitudeDelta: number;
      longitudeDelta: number;
    } | null,
    setLastExploreMapRegion: ( region: {
      latitude: number;
      longitude: number;
      latitudeDelta: number;
      longitudeDelta: number;
    } ) => set( state => ( {
      layout: {
        ...state.layout,
        lastExploreMapRegion: region,
      },
    } ) ),
  },
} );

export default createLayoutSlice;
