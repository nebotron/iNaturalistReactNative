/**
 * Learn more about using TypeScript with React Navigation:
 * https://reactnavigation.org/docs/typescript/?config=dynamic
 */

import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import type {
  CompositeScreenProps,
  NavigatorScreenParams,
  ParamListRoute,
} from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { DemoStepId, OnboardingStepId } from "components/Onboarding/onboardingSteps";
import type {
  ExploreFilters,
  ExploreLocationState,
  ExploreSearch,
  ExploreSubject,
  ExploreTab,
} from "providers/ExploreContext";
import type { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import type { StorageCategory } from "sharedHelpers/storageBreakdown";
import type { SharedData } from "sharedHooks/useShare";
import type { SavedSearch } from "stores/createExploreSearchesSlice";

export type TaxonTreeFilter = "all" | "seen" | "nearby";

export interface NearbyLocation { latitude: number; longitude: number }

export interface TaxonTreeStep {
  id: number;
  name?: string;
  preferred_common_name?: string;
  rank?: string;
  rank_level?: number;
  default_photo?: { url?: string | null };
}

// The taxon tree as it was when one of its taxa was tapped
export interface TaxonTreeParams {
  // The tapped taxon and what it's in, to show until the full taxon loads
  taxon: TaxonTreeStep;
  ancestors: TaxonTreeStep[];
  filter: TaxonTreeFilter;
  nearbyLocation?: NearbyLocation;
  showAllRanks: boolean;
  // How far down the screen each row was, by taxon id
  rowPositions: Record<number, number>;
}

export interface ExploreEntryParams {
  search?: ExploreSearch;
  subject?: ExploreSubject | null;
  location?: ExploreLocationState;
  activeTab?: ExploreTab;
  filters?: Partial<ExploreFilters>;
  sortBy?: OBSERVATIONS_SORT;
  // Opened from a link on the Hotspots view, so it opens on the view and sort
  // last chosen from a hotspot link
  fromHotspot?: boolean;
  // A saved search to load into this Explore, sent when one is loaded in an
  // Explore opened from a hotspot link on this one's Hotspots view
  loadSavedSearch?: SavedSearch;
}

// Note from the documentation:
// The type containing the mapping must be a type alias. It cannot be an interface.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type SharedStackParamList = {
  // From usePrepareStoreAndNavigate.ts
  // {
  //   entryScreen: "Camera";
  // }
  // From usePrepareStoreAndNavigate.ts
  // {
  //   entryScreen: "CameraWithDevice";
  //   lastScreen: "CameraWithDevice";
  // }
  // From PhotoLibrary
  // {
  //   lastScreen: "PhotoLibrary";
  // }
  // From AddObsButton
  // {
  //   previousScreen: ParamListRoute<RootStackParamList>;
  // };
  // From useNavigateWithTaxonSelected.ts
  // { lastScreen: "Suggestions" }
  // From useNavigateToObsEdit.ts
  // { lastScreen: "Match" }
  // From PhotoSharing
  // { lastScreen: "PhotoSharing" }
  // From GroupPhotosContainer
  // { lastScreen: "GroupPhotos" }
  // {
  //   entryScreen: "GroupPhotos",
  //   lastScreen: "GroupPhotos",
  // }
  // From useBackPress.ts; SoundRecorder.js; useNavigateWithTaxonSelected.ts; TaxonDetails.js
  // undefined
  ObsEdit: {
    lastScreen?: "Camera" |
      "CameraWithDevice" |
      "PhotoLibrary" |
      "Suggestions" |
      "Match" |
      "PhotoSharing" |
      "GroupPhotos";
    entryScreen?: "CameraWithDevice" | "GroupPhotos";
    // eslint-disable-next-line no-use-before-define
    previousScreen?: ParamListRoute<RootStackParamList>;
  } | undefined;
  // From MatchContainer
  // undefined
  LocationPicker: undefined;
  // From ExploreTaxonSearchModal, MyObservationsSimple,
  // ObsDetailsOverview, CommunityTaxon, SavedMatchContainer, ActivityItem, ProjectRequirements
  // TaxonGridItem
  // { id: taxon.id }
  // From MatchContainer
  // {
  //   id?: number | string;
  //   firstPhotoID?: number | string;
  //   representativePhoto?: { isRepresentativeButOtherTaxon?: boolean; id?: number | string };
  // };
  // From TaxonResult
  // {
  //   id: usableTaxon?.id,
  //   hideNavButtons,
  //   lastScreen,
  //   vision,
  //   firstPhotoID
  // }
  // From Taxonomy
  // {
  //   id: taxonId,
  //   hideNavButtons,
  //   usesVision: false,
  // }
  TaxonDetails: {
    // TODO: how can this be string?
    id?: number | string;
    // TODO: how can this be string?
    firstPhotoID?: number | string;
    representativePhoto?: {
      isRepresentativeButOtherTaxon?: boolean;
      id?: number | string;
    };
    hideNavButtons?: boolean;
    lastScreen?: "Suggestions";
    // Hint from callers that know the taxon rank without full taxon data (e.g. SpeciesGame)
    rankLevel?: number;
    // TODO: do we really use both?
    vision?: boolean;
    usesVision?: boolean;
    // Opened from the Explore taxon filter search (or a relative drill-down from it);
    // shows a select button that adds this taxon to the Explore taxon filters
    selectableForExplore?: boolean;
    // Opened from Audio ID; shows a link to top-faved sound observations
    fromAudioId?: boolean;
    // Opened from another taxon's tree, which this page picks up where that one left it
    taxonTree?: TaxonTreeParams;
  };
  // From App.js
  PhotoSharing: {
    item: SharedData;
  };
  // From usePrepareStoreAndNavigate.ts
  // {
  //   entryScreen: "CameraWithDevice";
  //   lastScreen: "CameraWithDevice";
  // }
  // From PhotoLibrary
  // {
  //   lastScreen: "PhotoLibrary";
  // }
  // From PhotoSharing
  // { lastScreen: "PhotoSharing" }
  // From GroupPhotosContainer
  // {
  //   entryScreen: "GroupPhotos",
  //   lastScreen: "GroupPhotos",
  // }
  // From SoundRecorder
  // { lastScreen: "SoundRecorder" }
  // From ObsEditHeader, with no params
  Match: {
    entryScreen?: "CameraWithDevice" | "GroupPhotos";
    lastScreen: "CameraWithDevice"
      | "PhotoLibrary"
      | "PhotoSharing"
      | "GroupPhotos"
      | "SoundRecorder";
  } | undefined;
  // From usePrepareStoreAndNavigate.ts
  // {
  //   entryScreen: "CameraWithDevice";
  //   lastScreen: "CameraWithDevice";
  // }
  // From IdentificationSection.js
  // {
  //   entryScreen: "ObsEdit";
  //   lastScreen: "ObsEdit";
  //   hideSkip: boolean;
  // }
  // From ObsEditHeader
  // {
  //   lastScreen: "ObsEdit";
  // }
  // From PhotoLibrary
  // {
  //   lastScreen: "PhotoLibrary";
  // }
  // From useObsDetailsSharedLogic.ts
  // {
  //   entryScreen: "ObsDetails",
  //   lastScreen: "ObsDetails",
  //   hideSkip: true,
  // }
  // From PhotoSharing
  // { lastScreen: "PhotoSharing" }
  // From GroupPhotosContainer
  // {
  //   entryScreen: "GroupPhotos",
  //   lastScreen: "GroupPhotos",
  // }
  Suggestions: {
    entryScreen?: "CameraWithDevice" | "ObsEdit" | "ObsDetails" | "GroupPhotos";
    lastScreen?: "CameraWithDevice" |
      "ObsEdit" |
      "PhotoLibrary" |
      "ObsDetails" |
      "PhotoSharing" |
      "GroupPhotos";
    hideSkip?: boolean;
  };
  // From useObsDetailsSharedLogic.ts
  // { lastScreen: "ObsDetails" }
  SuggestionsTaxonSearch: {
    entryScreen?: "ObsEdit";
    lastScreen: "ObsEdit" | "ObsDetails";
  };
  MatchTaxonSearchScreen: undefined;
  AddToProjects: undefined;
  // From About
  //  {
  //   title: t( "COMMUNITY-GUIDELINES" ),
  //   initialUrl: url,
  //   loggedIn: false,
  // }
  FullPageWebView: {
    title: string;
    initialUrl: string;
    loggedIn: boolean;
  };
  // From EvidenceList.js and GroupPhotos.tsx
  ImageCropEditor: {
    // Omitted when cropImport takes the queue from the import instead
    imageUri?: string;
    context: "groupPhotos" | "observationEdit";
    observationPhotoUuid?: string;
    // newPhotoUri is the photo's new file, when a cvOnly crop brightened it
    onCropSaved?: ( newPhotoUri?: string ) => void;
    // Save the crop only as the framing computer vision scores, leaving the
    // photo's own crop unchanged
    cvOnly?: boolean;
    // With cvOnly, still apply the brightness to the observation photo
    applyBrightness?: boolean;
    pendingImageUris?: string[];
    // Crop every photo of a photo library import, taking them from the
    // grouped photos in the store as the import lands them
    cropImport?: boolean;
    // Photos the import queue skips: the ones already in the grid before
    // this batch was picked
    skipUris?: string[];
  };
  // From TaxonDetails
  // { taxonId: number }
  SpeciesGame: {
    taxonId: number;
  };
  // From Taxonomy with one taxon, and from itself to pick another
  CompareTaxa: {
    taxonIds: number[];
    // The CompareTaxa screen that gets the taxon picked here. Missing when it's this one
    addToRouteKey?: string;
    // Passed on to any TaxonDetails opened from here
    hideNavButtons?: boolean;
    selectableForExplore?: boolean;
  };
  // From PostList and inatUrlNavigation
  PostDetails: {
    id: number;
  };
};

export type OnboardingStepParamList = {
  [StepId in Exclude<OnboardingStepId, "signup_credentials">]: undefined;
} & {
  // Trimmed, and already checked as available for a new account
  signup_credentials: { email: string };
};

export type OnboardingStackParamList = {
  // The carousel shown while FeatureFlag.OnboardingV2Enabled is off
  Onboarding: undefined;
} & OnboardingStepParamList;

// The education steps replayed from Settings
export type OnboardingReplayStackParamList = Pick<OnboardingStepParamList, DemoStepId>;

// Screens hosted by ExploreStackNavigator (Explore)
// The type containing the mapping must be a type alias. It cannot be an interface.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type ExploreStackParamList = {
  ExploreResults: { showBackButton?: boolean } | undefined;
  AdvancedSearch: undefined;
};

// Screens hosted by MyObservationsStackNavigator
// The type containing the mapping must be a type alias. It cannot be an interface.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type MyObservationsStackParamList = {
  MyObservationsResults: undefined;
  SearchMyObservations: undefined;
};

// Screens hosted by PhotoImporterStackScreens, which is registered in both the
// TabStackNavigator and the NoBottomTabStackNavigator
// Note from the documentation:
// The type containing the mapping must be a type alias. It cannot be an interface.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type PhotoImporterStackParamList = {
  // PhotoLibrary param options:
  // Being set on PhotoLibrary:
  // {
  //   fromGroupPhotos: false;
  // }
  // From GroupPhotos
  // {
  //   fromGroupPhotos: true;
  // }
  // From AddEvidenceSheet
  // {
  //   skipGroupPhotos: true;
  // }
  // From AddObsButton
  // {
  //   previousScreen: ParamListRoute<RootStackParamList>;
  // };
  PhotoLibrary: {
    fromGroupPhotos?: boolean;
    cmonBack?: boolean;
    lastScreen?: "Camera";
    fromAICamera?: boolean;
    skipGroupPhotos?: boolean;
    // eslint-disable-next-line no-use-before-define
    previousScreen?: ParamListRoute<RootStackParamList>;
  } | undefined;
  // From PhotoSharing
  // { lastScreen: "PhotoSharing" }
  GroupPhotos: { lastScreen?: "PhotoSharing" } | undefined;
};

// Tab-only routes (not from SharedStackScreens). Intersected with SharedStackParamList
// so TabStackParamList matches TabStackNavigator + SharedStackScreens.
// Note from the documentation:
// The type containing the mapping must be a type alias. It cannot be an interface.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type BaseTabStackParamList = {
  Menu: undefined;
  ObsList: undefined;
  RootExplore: {
    // Set when a taxon is selected on TaxonDetails (opened from the Explore taxon
    // filter search, or a relative drill-down from it) to add it to the taxon filters
    selectedTaxonForFilter?: object;
    loadSavedSearch?: ExploreEntryParams["loadSavedSearch"];
  } | undefined;
  // Explore opened from another screen (TaxonDetails, UserProfile,
  // ProjectDetails, ProjectRequirements) rather than from the Explore tab.
  Explore: ExploreEntryParams & {
    selectedTaxonForFilter?: object;
  };
  // From NotificationsListItem
  // {
  //   uuid: notification.resource_uuid,
  //   targetActivityItemID: notification.identification_id || notification.comment_id,
  // }
  // From Map, ObservationsFlashList, navigateToObsDetails, MyObservationsSimple
  // { uuid }
  // From useNavigateWithTaxonSelected
  // {
  //   uuid: currentObservation?.uuid,
  //   identTaxonId: selectedTaxon?.id,
  //   identTaxonFromVision: vision,
  //   identAt: Date.now(),
  // }
  // From TaxonDetails
  // {
  //   uuid: obsUuid,
  //   identTaxonId: taxon?.id,
  //   identAt: Date.now(),
  // }
  ObsDetails: {
    uuid: string;
    targetActivityItemID?: number;
    identAt?: number;
    identTaxonId?: number;
    identTaxonFromVision?: boolean;
    preloadedObservation?: object;
  };
  Notifications: undefined;
  // From ProjectRequirements, InlineUserBase, UserList
  // { userId: number }
  // From UserText
  // { login: string }
  UserProfile: {
    userId?: number;
    login?: string;
  };
  // From StatusSection and DetailsTab
  // { observationUUID: observation.uuid }
  DataQualityAssessment: { observationUUID: string };
  Projects: undefined;
  // From LoginForm
  // { id: params.projectId }
  ProjectDetails: { id: number };
  // From ProjectDetails
  // { id: project.id }
  ProjectRequirements: { id: number };
  // From ProjectDetails
  // {
  //   id: project.id,
  //   title: project.title,
  // }
  ProjectMembers: {
    id: number;
    title: string;
  };
  // From ProjectButton, ProjectSection
  // { observationUuid: observation.uuid }
  // From UserProfile
  // {
  //   userId,
  //   userLogin: user.login,
  // }
  ProjectList: {
    observationUuid?: string;
    userId?: number;
    userLogin?: string;
  };
  FollowersList: {
    userId: number;
    userLogin: string;
  };
  FollowingList: {
    userId: number;
    userLogin: string;
  };
  // From UserProfile
  // {
  //   userId: user?.id,
  //   userIcon: user?.icon_url,
  //   userLogin: user?.login,
  // }
  // From ProjectDetails
  // {
  //   projectIcon: project?.icon
  //   projectId: project?.id,
  //   projectTitle: project?.title,
  // }
  Journal: {
    projectIcon?: string;
    projectId?: number;
    projectTitle?: string;
    userIcon?: string;
    userId?: number;
    userLogin?: string;
  } | undefined;
  AudioId: undefined;
  // `saved` lists the clips saved by hand instead of one species' detections
  AudioIdHistory: { taxonId: number } | { saved: true };
  AudioIdClip: { id: string };
  AudioIdTaxa: undefined;
  CropLogViewer: undefined;
  LocationHistory: undefined;
  CameraPairs: undefined;
  // From MyObservationsSimple
  SpeciesTree: undefined;
  VideoStabilizer: undefined;
  LocationHistoryPointsMap: undefined;
  LocationHistoryDetailMap: {
    uuid: string;
    observationLat: number;
    observationLng: number;
    trackedLat: number;
    trackedLng: number;
    observationDate: string;
    distanceMeters: number | null;
  };
  Debug: undefined;
  UILibrary: undefined;
  UiLibraryItem: undefined;
  Log: undefined;
  SuggestionsHarness: undefined;
  Settings: undefined;
  TunableParams: undefined;
  StorageUsage: undefined;
  StorageCategoryFiles: { category: StorageCategory };
  UsbImportSettings: undefined;
  GearNicknamesSettings: undefined;
  About: undefined;
  Donate: undefined;
  Help: undefined;
};

export type TabStackParamList = BaseTabStackParamList &
  SharedStackParamList &
  PhotoImporterStackParamList;

// Params for TabStackNavigator when hosted inside BottomTabNavigator, including which
// inner stack screen should be shown first (see BottomTabNavigator initialParams).
interface TabParams {
  initialRouteName?: keyof BaseTabStackParamList;
}

// Note from the documentation:
// The type containing the mapping must be a type alias. It cannot be an interface.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type BottomTabParamList = {
  MenuTab: NavigatorScreenParams<TabStackParamList> & TabParams;
  ExploreTab: NavigatorScreenParams<TabStackParamList> & TabParams;
  ObservationsTab: NavigatorScreenParams<TabStackParamList> & TabParams;
  NotificationsTab: NavigatorScreenParams<TabStackParamList> & TabParams;
};

// Camera / import flow only; shared screens come from SharedStackScreens.
// Note from the documentation:
// The type containing the mapping must be a type alias. It cannot be an interface.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type BaseNoBottomTabStackParamList = {
  // From AddObsButton
  // {
  //   previousScreen: ParamListRoute<RootStackParamList>;
  // };
  // From MyObservationsEmptySimple.js
  // { camera: "AI" }
  // From AddEvidenceSheet.js
  // {
  //   addEvidence: true,
  //   camera: "Standard",
  // }
  Camera: {
    addEvidence?: boolean;
    camera?: "AI" | "Standard";
    // eslint-disable-next-line no-use-before-define
    previousScreen?: ParamListRoute<RootStackParamList>;
  };
  // From AddObsButton
  // {
  //   previousScreen: ParamListRoute<RootStackParamList>;
  // };
  // From AddEvidenceSheet
  // { addEvidence: true }
  SoundRecorder: {
    addEvidence?: boolean;
    // eslint-disable-next-line no-use-before-define
    previousScreen?: ParamListRoute<RootStackParamList>;
  };
};

export type NoBottomTabStackParamList = BaseNoBottomTabStackParamList &
  SharedStackParamList &
  PhotoImporterStackParamList;

// Note from the documentation:
// The type containing the mapping must be a type alias. It cannot be an interface.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type LoginStackParamList = {
  // From SignUpConfirmationForm
  // no params
  // From useLinking
  // { emailConfirmed: true }
  Login: {
    emailConfirmed?: boolean;
    // Opened from an onboarding step, so signing in or signing up continues
    // onboarding
    fromOnboarding?: boolean;
    prevScreen?: string;
    projectId?: number;
  } | undefined;
  SignUp: undefined;
  ForgotPassword: undefined;
  LearnMore: undefined;
  SignUpConfirmation: {
    user: {
      email: string;
    };
  };
  // After Apple or Google sign-in creates an account
  SignUpUsername: undefined;
  FullPageWebView: undefined;
};

// Note from the documentation:
// The type containing the mapping must be a type alias. It cannot be an interface.
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type RootStackParamList = {
  OnboardingStackNavigator: NavigatorScreenParams<OnboardingStackParamList>;
  TabNavigator: NavigatorScreenParams<BottomTabParamList>;
  NoBottomTabStackNavigator: NavigatorScreenParams<NoBottomTabStackParamList>;
  LoginStackNavigator: NavigatorScreenParams<LoginStackParamList>;
  OnboardingReplayStackNavigator:
    NavigatorScreenParams<OnboardingReplayStackParamList> | undefined;
};

export type RootStackScreenProps = NativeStackScreenProps<RootStackParamList>;

export type OnboardingStackScreenProps<T extends keyof OnboardingStackParamList> =
  CompositeScreenProps<
    NativeStackScreenProps<OnboardingStackParamList, T>,
    RootStackScreenProps
  >;

export type BottomTabProps =
  CompositeScreenProps<
    BottomTabScreenProps<BottomTabParamList>,
    RootStackScreenProps
  >;

export type TabStackScreenProps<T extends keyof TabStackParamList> =
  CompositeScreenProps<
    NativeStackScreenProps<TabStackParamList, T>,
    BottomTabProps
  >;

// ExploreStackNavigator is nested inside RootExplore. This composite type
// acknowledges Explore screens access to outer-stack routes
export type ExploreStackScreenProps<T extends keyof ExploreStackParamList> =
  CompositeScreenProps<
    NativeStackScreenProps<ExploreStackParamList, T>,
    TabStackScreenProps<"RootExplore">
  >;

// MyObservationsStackNavigator is nested inside ObsList. This composite type
// acknowledges MyObservations screens access to outer-stack routes
export type MyObservationsStackScreenProps<T extends keyof MyObservationsStackParamList> =
  CompositeScreenProps<
    NativeStackScreenProps<MyObservationsStackParamList, T>,
    TabStackScreenProps<"ObsList">
  >;

export type NoBottomTabStackScreenProps<T extends keyof NoBottomTabStackParamList> =
  CompositeScreenProps<
    NativeStackScreenProps<NoBottomTabStackParamList, T>,
    RootStackScreenProps
  >;

export type LoginStackScreenProps<T extends keyof LoginStackParamList> =
  CompositeScreenProps<
    NativeStackScreenProps<LoginStackParamList, T>,
    RootStackScreenProps
  >;

// https://reactnavigation.org/docs/typescript/?config=dynamic#specifying-default-types-for-usenavigation-link-ref-etc
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
