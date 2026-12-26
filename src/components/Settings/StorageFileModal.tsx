import CustomImageZoom from "components/MediaViewer/CustomImageZoom";
import OverlayIconButton from "components/MediaViewer/OverlayIconButton";
import { Body2, Body4, Modal } from "components/SharedComponents";
import { View } from "components/styledComponents";
import React, { useEffect, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatObsFieldDatetime } from "sharedHelpers/dateAndTime";
import imageFileSize from "sharedHelpers/imageFileSize";
import type { StorageFile } from "sharedHelpers/storageFiles";
import { formatFileSize, storageFileUri } from "sharedHelpers/storageFiles";
import { useTranslation } from "sharedHooks";

import StorageFileThumbnail from "./StorageFileThumbnail";

interface ContentsProps {
  file: StorageFile;
  onClose: ( ) => void;
}

const StorageFileDetails = ( { file, onClose }: ContentsProps ) => {
  const { t } = useTranslation( );
  const insets = useSafeAreaInsets( );
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>( null );
  const uri = storageFileUri( file );
  const isImage = file.kind === "image";

  useEffect( ( ) => {
    let cancelled = false;
    if ( isImage ) {
      imageFileSize( uri )
        .then( size => { if ( !cancelled ) setDimensions( size ); } )
        .catch( ( ) => undefined );
    }
    return ( ) => { cancelled = true; };
  }, [isImage, uri] );

  const facts = [
    formatFileSize( file.bytes ),
    dimensions && `${dimensions.w} × ${dimensions.h}`,
  ].filter( Boolean ).join( " · " );
  const dates = [
    file.lastUsedAt
      && t( "Last-used-date", { date: formatObsFieldDatetime( new Date( file.lastUsedAt ) ) } ),
    // Of a cached image, this is the date it was last used
    file.modifiedAt && file.modifiedAt !== file.lastUsedAt
      && t( "Modified-date", { date: formatObsFieldDatetime( new Date( file.modifiedAt ) ) } ),
    file.createdAt
      && t( "Saved-date--storage", {
        date: formatObsFieldDatetime( new Date( file.createdAt ) ),
      } ),
  ].filter( ( date ): date is string => !!date );

  return (
    <View className="flex-1 bg-black" testID="StorageFileModal">
      <View className="flex-1 items-center justify-center">
        {isImage
          ? <CustomImageZoom uri={uri} fullResolution onSwipeToClose={onClose} />
          : <StorageFileThumbnail file={file} />}
      </View>
      <View
        className="absolute bottom-0 left-0 right-0 bg-black/60 px-4 pt-3"
        style={{ paddingBottom: insets.bottom + 12 }}
        pointerEvents="none"
      >
        <Body2 className="text-white">{facts}</Body2>
        {dates.map( date => <Body4 key={date} className="text-white mt-1">{date}</Body4> )}
        <Body4 className="text-white mt-1">{file.name}</Body4>
      </View>
      <View className="absolute left-0" style={{ top: insets.top }}>
        <OverlayIconButton
          icon="close"
          accessibilityLabel={t( "Close" )}
          onPress={onClose}
        />
      </View>
    </View>
  );
};

interface Props {
  file: StorageFile | null;
  onClose: ( ) => void;
}

// One stored file full screen: the image, zoomable, over its size and dates
const StorageFileModal = ( { file, onClose }: Props ) => (
  <Modal
    showModal={!!file}
    fullScreen
    closeModal={onClose}
    disableSwipeDirection
    modal={file
      ? <StorageFileDetails file={file} onClose={onClose} />
      : null}
  />
);

export default StorageFileModal;
