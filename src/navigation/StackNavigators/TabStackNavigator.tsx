// eslint-disable-next-line import/no-extraneous-dependencies
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import About from "components/About";
import AudioId from "components/AudioId/AudioId";
import AudioIdClip from "components/AudioId/AudioIdClip";
import AudioIdHistory from "components/AudioId/AudioIdHistory";
import AudioIdTaxa from "components/AudioId/AudioIdTaxa";
import CameraPairs from "components/CameraPairs/CameraPairs";
import CropLogViewer from "components/CropLog/CropLogViewer";
import Developer from "components/Developer/Developer";
import Log from "components/Developer/Log";
import SuggestionsHarness from "components/Developer/SuggestionsHarness";
import UiLibrary from "components/Developer/UiLibrary";
import UiLibraryItem from "components/Developer/UiLibraryItem";
import Donate from "components/Donate/Donate";
import ExploreContainer from "components/Explore/ExploreContainer";
import Help from "components/Help/Help";
import Journal from "components/Journal/Journal";
import LocationHistory from "components/LocationHistory/LocationHistory";
import LocationHistoryDetailMap from "components/LocationHistory/LocationHistoryDetailMap";
import LocationHistoryPointsMap from "components/LocationHistory/LocationHistoryPointsMap";
import Menu from "components/Menu/Menu";
import MyObservationsContainer from "components/MyObservations/MyObservationsContainer";
import Notifications from "components/Notifications/Notifications";
import DQAContainer from "components/ObsDetails/DQAContainer";
import ObsDetailsScreen from "components/ObsDetailsSharedComponents/ObsDetailsScreen";
import ProjectDetailsContainer from "components/ProjectDetails/ProjectDetailsContainer";
import ProjectMembers from "components/ProjectDetails/ProjectMembers";
import ProjectRequirements from "components/ProjectDetails/ProjectRequirements";
import ProjectListContainer from "components/ProjectList/ProjectListContainer";
import ProjectsContainer from "components/Projects/ProjectsContainer";
import GearNicknamesSetting from "components/Settings/GearNicknamesSetting";
import Settings from "components/Settings/Settings";
import StorageCategoryFiles from "components/Settings/StorageCategoryFiles";
import StorageUsage from "components/Settings/StorageUsage";
import TunableParams from "components/Settings/TunableParams";
import UsbImportSetting from "components/Settings/UsbImportSetting";
import { Heading4 } from "components/SharedComponents";
import SpeciesTree from "components/SpeciesTree/SpeciesTree";
import FollowersList from "components/UserProfile/FollowersList";
import FollowingList from "components/UserProfile/FollowingList";
import UserProfile from "components/UserProfile/UserProfile";
import VideoStabilizer from "components/VideoStabilizer/VideoStabilizer";
import { t } from "i18next";
import ContextHeader from "navigation/ContextHeader";
import {
  blankHeaderTitle,
  fadeInComponent,
  hideHeader,
  preventSwipeToGoBack,
  removeBottomBorder,
  showHeader,
  showLongHeader,
} from "navigation/navigationOptions";
import { StackHostProvider } from "navigation/StackHostContext";
import type { BottomTabProps, TabStackParamList } from "navigation/types";
import React from "react";
import colors from "styles/tailwindColors";

import PhotoImporterStackScreens from "./PhotoImporterStackScreens";
import SharedStackScreens from "./SharedStackScreens";

const aboutTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "ABOUT-INATURALIST" )}
  </Heading4>
);
const donateTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "DONATE" )}
  </Heading4>
);
const helpTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "HELP" )}
  </Heading4>
);
const dqaTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "DATA-QUALITY-ASSESSMENT" )}
  </Heading4>
);
const projectRequirementsTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "PROJECT-REQUIREMENTS" )}
  </Heading4>
);
const settingsTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "SETTINGS" )}
  </Heading4>
);
const tunableParamsTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "TUNABLE-PARAMETERS" )}
  </Heading4>
);
const storageUsageTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "STORAGE-USAGE" )}
  </Heading4>
);
const usbImportSettingsTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "USB-PHOTO-IMPORT" )}
  </Heading4>
);
const gearNicknamesSettingsTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "CAMERA-AND-LENS-NICKNAMES" )}
  </Heading4>
);

const audioIdTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "AUDIO-ID" )}
  </Heading4>
);
const audioIdHistoryTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "HEARD--audio-id" )}
  </Heading4>
);
const audioIdClipTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "CLIP--audio-id" )}
  </Heading4>
);
const audioIdTaxaTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "LISTENING-FOR" )}
  </Heading4>
);
const cropLogTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "CROP-LOG" )}
  </Heading4>
);
const cameraPairsTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "CAMERA-PAIRS" )}
  </Heading4>
);
const speciesTreeTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "SPECIES-TREE" )}
  </Heading4>
);
const videoStabilizerTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "VIDEO-STABILIZER" )}
  </Heading4>
);
const locationHistoryTitle = () => (
  <Heading4 accessibilityRole="header" numberOfLines={1}>
    {t( "LOCATION-HISTORY" )}
  </Heading4>
);
// eslint-disable-next-line i18next/no-literal-string
const debugTitle = () => <Heading4 className="text-white">DEBUG</Heading4>;
// eslint-disable-next-line i18next/no-literal-string
const uiLibTitle = () => <Heading4 className="text-white">UI LIBRARY</Heading4>;
// eslint-disable-next-line i18next/no-literal-string
const uiLibItemTitle = () => <Heading4 className="text-white">UI LIBRARY ITEM</Heading4>;
// eslint-disable-next-line i18next/no-literal-string
const logTitle = () => <Heading4 className="text-white">LOG</Heading4>;
const suggestionsHarnessTitle = () => (
  // eslint-disable-next-line i18next/no-literal-string
  <Heading4 className="text-white">SUGGESTIONS HARNESS</Heading4>
);

// note: react navigation 7 will have a layout prop
// which should replace all of these individual wrappers
const FadeInUserProfile = ( ) => fadeInComponent( <UserProfile /> );
const FadeInObsDetailsScreen = ( ) => fadeInComponent( <ObsDetailsScreen /> );
const FadeInDQAContainer = ( ) => fadeInComponent( <DQAContainer /> );
const FadeInProjectsContainer = ( ) => fadeInComponent( <ProjectsContainer /> );
const FadeInProjectDetailsContainer = ( ) => fadeInComponent( <ProjectDetailsContainer /> );
const FadeInProjectRequirements = ( ) => fadeInComponent( <ProjectRequirements /> );
const FadeInProjectMembers = ( ) => fadeInComponent( <ProjectMembers /> );
const FadeInSettings = ( ) => fadeInComponent( <Settings /> );
const FadeInTunableParams = ( ) => fadeInComponent( <TunableParams /> );
const FadeInStorageCategoryFiles = ( ) => fadeInComponent( <StorageCategoryFiles /> );
const FadeInStorageUsage = ( ) => fadeInComponent( <StorageUsage /> );
const FadeInUsbImportSettings = ( ) => fadeInComponent( <UsbImportSetting /> );
const FadeInGearNicknamesSettings = ( ) => fadeInComponent( <GearNicknamesSetting /> );
const FadeInHelp = ( ) => fadeInComponent( <Help /> );
const FadeInAbout = ( ) => fadeInComponent( <About /> );
const FadeInDonate = ( ) => fadeInComponent( <Donate /> );
const FadeInProjectList = ( ) => fadeInComponent( <ProjectListContainer /> );
const FadeInFollowersList = ( ) => fadeInComponent( <FollowersList /> );
const FadeInFollowingList = ( ) => fadeInComponent( <FollowingList /> );
const FadeInJournal = ( ) => fadeInComponent( <Journal /> );

const BASE_SCREEN_OPTIONS = {
  headerBackButtonDisplayMode: "minimal",
  headerTintColor: colors.darkGray,
} as const;

const DQA_OPTIONS = {
  ...showLongHeader,
  headerTitle: dqaTitle,
} as const;

const USER_PROFILE_OPTIONS = {
  ...showHeader,
  ...blankHeaderTitle,
  ...removeBottomBorder,
} as const;

const LIST_OPTIONS = {
  header: ContextHeader,
  alignStart: true,
  lazy: true,
} as const;

const OBS_DETAILS_OPTIONS = {
  ...showHeader,
  ...blankHeaderTitle,
} as const;

const DEBUG_GROUP_SCREEN_OPTIONS = {
  headerStyle: { backgroundColor: "deeppink", color: "white" },
  headerTintColor: "white",
  headerTitleStyle: { color: "white" },
} as const;

const Stack = createNativeStackNavigator<TabStackParamList>( );

export const SCREEN_NAME_MENU = "Menu";
export const SCREEN_NAME_ROOT_EXPLORE = "RootExplore";
export const SCREEN_NAME_OBS_LIST = "ObsList";
export const SCREEN_NAME_NOTIFICATIONS = "Notifications";

const TabStackNavigator = ( { route }: BottomTabProps ) => {
  const initialRouteName
    = route?.params?.initialRouteName || SCREEN_NAME_OBS_LIST;

  return (
    <StackHostProvider value={{ hasBottomTabBar: true }}>
      <Stack.Navigator
        initialRouteName={initialRouteName}
        screenOptions={BASE_SCREEN_OPTIONS}
      >
        {/* Screens with no header */}
        <Stack.Group
          screenOptions={{ ...hideHeader }}
        >
          <Stack.Screen
            name={SCREEN_NAME_MENU}
            component={Menu}
            options={{
              ...preventSwipeToGoBack,
              animation: "none",
            }}
          />
          <Stack.Screen
            name={SCREEN_NAME_OBS_LIST}
            component={MyObservationsContainer}
            options={{
              ...preventSwipeToGoBack,
              animation: "none",
            }}
          />
          <Stack.Screen
            name={SCREEN_NAME_ROOT_EXPLORE}
            component={ExploreContainer}
            options={{
              ...preventSwipeToGoBack,
              animation: "none",
            }}
          />
          <Stack.Screen
            name={SCREEN_NAME_NOTIFICATIONS}
            component={Notifications}
            options={preventSwipeToGoBack}
          />
          <Stack.Screen
            name="Explore"
            component={ExploreContainer}
          />
          <Stack.Screen
            name="ObsDetails"
            component={FadeInObsDetailsScreen}
            options={OBS_DETAILS_OPTIONS}
          />
        </Stack.Group>
        <Stack.Screen
          name="UserProfile"
          component={FadeInUserProfile}
          options={USER_PROFILE_OPTIONS}
        />
        <Stack.Screen
          name="DataQualityAssessment"
          component={FadeInDQAContainer}
          options={DQA_OPTIONS}
        />
        {SharedStackScreens( )}
        {PhotoImporterStackScreens( )}
        {/* Project Stack Group */}
        <Stack.Group
          screenOptions={{
            ...blankHeaderTitle,
          }}
        >
          <Stack.Screen
            name="Projects"
            component={FadeInProjectsContainer}
            options={{
              ...removeBottomBorder,
              ...preventSwipeToGoBack,
            }}
          />
          <Stack.Screen
            name="ProjectDetails"
            component={FadeInProjectDetailsContainer}
            options={{
              ...showHeader,
            }}
          />
          <Stack.Screen
            name="ProjectRequirements"
            component={FadeInProjectRequirements}
            options={{
              ...showHeader,
              headerTitle: projectRequirementsTitle,
            }}
          />
          <Stack.Screen
            name="ProjectMembers"
            component={FadeInProjectMembers}
            options={LIST_OPTIONS}
          />
          <Stack.Screen
            name="ProjectList"
            component={FadeInProjectList}
            options={LIST_OPTIONS}
          />
          <Stack.Screen
            name="FollowersList"
            component={FadeInFollowersList}
            options={LIST_OPTIONS}
          />
          <Stack.Screen
            name="FollowingList"
            component={FadeInFollowingList}
            options={LIST_OPTIONS}
          />
          <Stack.Screen
            name="Journal"
            component={FadeInJournal}
            options={LIST_OPTIONS}
          />
          <Stack.Screen
            name="AudioId"
            component={AudioId}
            options={{
              headerTitle: audioIdTitle,
            }}
          />
          <Stack.Screen
            name="AudioIdHistory"
            component={AudioIdHistory}
            options={{ headerTitle: audioIdHistoryTitle }}
          />
          <Stack.Screen
            name="AudioIdClip"
            component={AudioIdClip}
            options={{ headerTitle: audioIdClipTitle, ...preventSwipeToGoBack }}
          />
          <Stack.Screen
            name="AudioIdTaxa"
            component={AudioIdTaxa}
            options={{ headerTitle: audioIdTaxaTitle }}
          />
          <Stack.Screen
            name="CropLogViewer"
            component={CropLogViewer}
            options={{
              headerTitle: cropLogTitle,
            }}
          />
          <Stack.Screen
            name="LocationHistory"
            component={LocationHistory}
            options={{
              headerTitle: locationHistoryTitle,
            }}
          />
          <Stack.Screen
            name="CameraPairs"
            component={CameraPairs}
            options={{
              headerTitle: cameraPairsTitle,
            }}
          />
          <Stack.Screen
            name="SpeciesTree"
            component={SpeciesTree}
            options={{
              headerTitle: speciesTreeTitle,
            }}
          />
          <Stack.Screen
            name="VideoStabilizer"
            component={VideoStabilizer}
            options={{
              headerTitle: videoStabilizerTitle,
            }}
          />
          <Stack.Screen
            name="LocationHistoryPointsMap"
            component={LocationHistoryPointsMap}
            options={{
              headerTitle: locationHistoryTitle,
            }}
          />
          <Stack.Screen
            name="LocationHistoryDetailMap"
            component={LocationHistoryDetailMap}
            options={{
              // Reuses the LocationPicker interface, which renders its own
              // header and close button, so hide the native stack header.
              headerShown: false,
            }}
          />
        </Stack.Group>
        {/* Developer Stack Group */}
        <Stack.Group
          screenOptions={DEBUG_GROUP_SCREEN_OPTIONS}
        >
          <Stack.Screen
            name="Debug"
            component={Developer}
            options={{ headerTitle: debugTitle }}

          />
          <Stack.Screen
            name="UILibrary"
            component={UiLibrary}
            options={{ headerTitle: uiLibTitle }}
          />
          <Stack.Screen
            name="UiLibraryItem"
            component={UiLibraryItem}
            options={{ headerTitle: uiLibItemTitle }}
          />
          <Stack.Screen
            component={Log}
            name="Log"
            options={( { headerTitle: logTitle } )}
          />
          <Stack.Screen
            name="SuggestionsHarness"
            component={SuggestionsHarness}
            options={{ headerTitle: suggestionsHarnessTitle }}
          />
        </Stack.Group>
        {/* Header with no bottom border */}
        <Stack.Group
          screenOptions={{
            headerTitleAlign: "center",
            ...removeBottomBorder,
          }}
        >
          <Stack.Screen
            name="Settings"
            component={FadeInSettings}
            options={{
              headerTitle: settingsTitle,
            }}
          />
          <Stack.Screen
            name="TunableParams"
            component={FadeInTunableParams}
            options={{
              headerTitle: tunableParamsTitle,
            }}
          />
          <Stack.Screen
            name="StorageUsage"
            component={FadeInStorageUsage}
            options={{
              headerTitle: storageUsageTitle,
            }}
          />
          <Stack.Screen
            name="StorageCategoryFiles"
            component={FadeInStorageCategoryFiles}
            options={{
              headerTitle: storageUsageTitle,
            }}
          />
          <Stack.Screen
            name="UsbImportSettings"
            component={FadeInUsbImportSettings}
            options={{
              headerTitle: usbImportSettingsTitle,
            }}
          />
          <Stack.Screen
            name="GearNicknamesSettings"
            component={FadeInGearNicknamesSettings}
            options={{
              headerTitle: gearNicknamesSettingsTitle,
            }}
          />
          <Stack.Screen
            name="About"
            component={FadeInAbout}
            options={{
              headerTitle: aboutTitle,
            }}
          />
          <Stack.Screen
            name="Donate"
            component={FadeInDonate}
            options={{
              headerTitle: donateTitle,
            }}
          />
          <Stack.Screen
            name="Help"
            component={FadeInHelp}
            options={{
              headerTitle: helpTitle,
            }}
          />
        </Stack.Group>
      </Stack.Navigator>
    </StackHostProvider>
  );
};

export default TabStackNavigator;
