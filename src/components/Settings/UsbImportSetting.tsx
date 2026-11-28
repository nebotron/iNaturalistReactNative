import {
  Body3,
  Button,
  RadioButtonRow,
  ScrollViewWrapper,
} from "components/SharedComponents";
import React, { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import type { UsbFolderDiagnostics } from "sharedHelpers/usbStorage";
import {
  forgetUsbFolder,
  getUsbFolderDiagnostics,
  isCameraSubfolder,
  isUsbImportSupported,
  pickUsbFolder,
  refreshUsbCardState,
} from "sharedHelpers/usbStorage";
import { useTranslation } from "sharedHooks";
import useStore from "stores/useStore";

const UsbImportSetting = ( ) => {
  const { t } = useTranslation( );
  // Diagnostics rather than just the folder name: the name is null whenever the
  // drive isn't attached, which is most of the time, and a screen that says
  // "choose a folder" to someone who already chose one invites them to choose
  // another. bookmarkPresent says whether the feature is set up at all.
  const [folder, setFolder] = useState<UsbFolderDiagnostics | null>( null );
  const deleteAfterImport = useStore( state => state.layout.usbDeleteAfterImport );
  const setDeleteAfterImport = useStore( state => state.layout.setUsbDeleteAfterImport );

  const refresh = useCallback( async ( ) => {
    setFolder( await getUsbFolderDiagnostics( ) );
    await refreshUsbCardState( );
  }, [] );

  useEffect( ( ) => {
    getUsbFolderDiagnostics( ).then( setFolder );
  }, [] );

  const chooseFolder = useCallback( async ( ) => {
    await pickUsbFolder( );
    await refresh( );
  }, [refresh] );

  const forgetFolder = useCallback( async ( ) => {
    await forgetUsbFolder( );
    await refresh( );
  }, [refresh] );

  if ( !isUsbImportSupported( ) ) return null;

  const configured = !!folder?.bookmarkPresent;
  // The dead end this screen exists to prevent: a folder the camera fills once
  // and then abandons. Only visible while the drive is attached, since the
  // folder's parent can't be read otherwise — which is also the moment the
  // user is most likely here wondering why nothing imported.
  const cameraSubfolder = isCameraSubfolder( folder );

  const description = ( ) => {
    if ( !configured ) return t( "USB-import-choose-folder" );
    if ( folder?.name ) return t( "USB-import-folder-chosen", { folder: folder.name } );
    return t( "USB-import-folder-chosen-drive-not-connected" );
  };

  return (
    <ScrollViewWrapper>
      <View className="p-4">
        <Body3 className="mb-[15px]">{t( "USB-import-how-it-works" )}</Body3>
        <Body3 className="mb-[15px]">{description( )}</Body3>
        {cameraSubfolder && (
          <Body3 className="mb-[15px] color-warningRed">
            {t( "USB-import-folder-is-a-camera-subfolder", { folder: folder?.name } )}
          </Body3>
        )}
        <Body3>{t( "USB-import-after-importing" )}</Body3>
        <RadioButtonRow
          classNames="ml-[6px] mt-[15px]"
          smallLabel
          checked={!deleteAfterImport}
          onPress={( ) => setDeleteAfterImport( false )}
          label={t( "Keep-on-drive" )}
        />
        <RadioButtonRow
          classNames="ml-[6px] mt-[15px] mb-[15px]"
          smallLabel
          checked={deleteAfterImport}
          onPress={( ) => setDeleteAfterImport( true )}
          label={t( "Delete-from-drive" )}
        />
        <Button
          level={cameraSubfolder || !configured
            ? "primary"
            : "neutral"}
          text={configured
            ? t( "CHANGE-USB-FOLDER" )
            : t( "CHOOSE-USB-FOLDER" )}
          onPress={chooseFolder}
        />
        {configured && (
          <Button
            className="mt-[15px]"
            level="neutral"
            text={t( "FORGET-USB-FOLDER" )}
            onPress={forgetFolder}
          />
        )}
      </View>
    </ScrollViewWrapper>
  );
};

export default UsbImportSetting;
