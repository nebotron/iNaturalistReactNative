import { useNavigation } from "@react-navigation/native";
import {
  Button,
  Heading4,
  ScrollViewWrapper,
} from "components/SharedComponents";
import type { TabStackScreenProps } from "navigation/types";
import React from "react";
import {
  View,
} from "react-native";
import changeLanguage from "sharedHelpers/changeLanguage";
import { isUsbImportSupported } from "sharedHelpers/usbStorage";
import {
  useCurrentUser,
  useTranslation,
} from "sharedHooks";
import useFeatureFlag from "sharedHooks/useFeatureFlag";
import { FeatureFlag } from "stores/createFeatureFlagSlice";

import AdvancedSettings from "./AdvancedSettings";
import LanguageSetting from "./LanguageSetting";
import LoggedInDefaultSettings from "./LoggedInDefaultSettings";

const Settings = ( ) => {
  const { t } = useTranslation();
  const currentUser = useCurrentUser( );
  const navigation = useNavigation<TabStackScreenProps<"Settings">["navigation"]>( );
  const onboardingV2Enabled = useFeatureFlag( FeatureFlag.OnboardingV2Enabled );

  return (
    <ScrollViewWrapper>
      <View className="p-4">
        <Heading4 className="mb-[15px]">{t( "ADVANCED-SETTINGS" )}</Heading4>
        <AdvancedSettings />
        {currentUser
          ? <LoggedInDefaultSettings onLocaleChange={changeLanguage} />
          : (
            <View className="mt-[30px]">
              <LanguageSetting onChange={changeLanguage} />
            </View>
          )}
        {isUsbImportSupported( ) && (
          <Button
            className="mt-[30px]"
            level="neutral"
            text={t( "USB-PHOTO-IMPORT" )}
            onPress={( ) => navigation.navigate( "UsbImportSettings" )}
          />
        )}
        <Button
          className="mt-[15px]"
          level="neutral"
          text={t( "CAMERA-AND-LENS-NICKNAMES" )}
          onPress={( ) => navigation.navigate( "GearNicknamesSettings" )}
        />
        <Button
          className="mt-[15px]"
          level="neutral"
          text={t( "TUNABLE-PARAMETERS" )}
          onPress={( ) => navigation.navigate( "TunableParams" )}
        />
        <Button
          className="mt-[15px]"
          level="neutral"
          text={t( "STORAGE-USAGE" )}
          onPress={( ) => navigation.navigate( "StorageUsage" )}
        />
        {onboardingV2Enabled && (
          <View className={currentUser
            ? "mt-9"
            : undefined}
          >
            <Heading4>{t( "INATURALIST-DEMO" )}</Heading4>
            <Button
              className="mt-4"
              text={t( "REPLAY-DEMO" )}
              onPress={( ) => navigation.navigate( "OnboardingReplayStackNavigator" )}
              testID="Settings.replayDemo"
            />
          </View>
        )}
      </View>
    </ScrollViewWrapper>
  );
};

export default Settings;
