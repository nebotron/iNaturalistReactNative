import DevicePhotoImage from "components/PhotoImporter/DevicePhotoImage";
import groupedPhotoKey from "components/PhotoImporter/helpers/groupedPhotoKey";
import { applyGroupPhotosPinchCrop } from "components/PhotoImporter/helpers/groupPhotoCrops";
import type { VideoClip } from "components/PhotoImporter/helpers/videoImportHelpers";
import { canEditVideoGif } from "components/PhotoImporter/helpers/videoImportHelpers";
import {
  ActivityIndicator,
  Carousel,
  CarouselDots,
  INatIcon,
  INatIconButton,
} from "components/SharedComponents";
import DuplicateUploadBadge from
  "components/SharedComponents/DuplicateUploadBadge/DuplicateUploadBadge";
import { isCroppable } from "components/SharedComponents/ImageCrop/groupCropResume";
import SoundPlayButton from "components/SharedComponents/SoundPlayButton";
import { Pressable, View } from "components/styledComponents";
import React, { memo, useCallback, useState } from "react";
import type { ViewStyle } from "react-native";
import { StyleSheet } from "react-native";
import { getBrightness } from "sharedHelpers/brightnessLog";
import { subjectCropForFraming } from "sharedHelpers/detectSubjectInImage";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import useSubjectDetectionForUri from "sharedHelpers/useSubjectDetectionForUri";
import useTranslation from "sharedHooks/useTranslation";
import colors from "styles/tailwindColors";

// Plain styles with cssInterop={false} for what every cell draws: NativeWind
// wraps every View in hooks of its own, className or not, and a Group Photos
// cell drew 31 of them. Each matches the classes it replaced
// (tests/unit/components/ObservationsFlashList/plainTileStyles.test.js).
export const groupPhotoStyles = StyleSheet.create( {
  // relative
  relative: { position: "relative" },
  // absolute bottom-2 left-2 flex-row gap-2 z-20
  actionButtons: {
    position: "absolute",
    bottom: 8,
    left: 8,
    flexDirection: "row",
    rowGap: 8,
    columnGap: 8,
    zIndex: 20,
  },
  // absolute top-2 left-2 z-20
  topLeftButton: {
    position: "absolute", top: 8, left: 8, zIndex: 20,
  },
  // absolute inset-0 border-4 border-inatGreen items-end p-1 z-10
  selectedOverlay: {
    position: "absolute",
    inset: 0,
    borderWidth: 4,
    borderColor: colors.inatGreen,
    alignItems: "flex-end",
    padding: 4,
    zIndex: 10,
  },
  // absolute bottom-0 w-full z-10
  carouselDots: {
    position: "absolute", bottom: 0, width: "100%", zIndex: 10,
  },
} );

interface PhotoItem {
  image: {
    uri: string;
    key?: string;
    cropOriginalUri?: string;
    crop?: NormalizedCrop;
  };
  isDuplicateUpload?: boolean;
  pending?: boolean;
  // False while a video is still being made into a GIF
  croppable?: boolean;
  // Set on a GIF made from a video, with the part of it the GIF shows
  videoUri?: string;
  videoClip?: VideoClip;
}

interface Item {
  photos?: PhotoItem[];
  soundUri?: string;
}

interface Props {
  duplicateItem: ( item: Item ) => void;
  // Opens the trim and frame rate editor for a GIF made from a video
  editGif?: ( photo: PhotoItem ) => void;
  isDuplicatingPhotos?: boolean;
  isSelected: boolean;
  item: Item;
  // Removes just the photo when given one, otherwise the whole item
  removeItem: ( item: Item, photo?: PhotoItem ) => void;
  toggleSelected: ( item: Item ) => void;
  separateItem: ( item: Item ) => void;
  style?: ViewStyle;
}

interface CellProps {
  photo: PhotoItem;
  cellWidth: number;
  style?: ViewStyle;
  mediaCount: number;
  onPress: ( ) => void;
  duplicateLabel: string;
}

// One photo in a cell. A photo the user hasn't framed in the crop editor (or
// by pinching) is framed on its subject by the AI subject detector, for
// display only: the file isn't cropped until the user frames it themselves. A
// GIF is shown whole until then, since its subject moves.
const GroupPhotoCell = ( {
  photo,
  cellWidth,
  style,
  mediaCount,
  onPress,
  duplicateLabel,
}: CellProps ) => {
  const { uri, crop, cropOriginalUri } = photo.image;
  const croppable = isCroppable( photo );
  const needsDetection = !crop && !cropOriginalUri && croppable && !isAnimatedImageUri( uri );
  // Once pinched, the cell's framing is the user's; a detection resolving
  // afterwards mustn't reframe it.
  const [pinchedUri, setPinchedUri] = useState<string | null>( null );
  const detection = useSubjectDetectionForUri( needsDetection
    ? uri
    : undefined );
  const zoomCrop = crop ?? ( pinchedUri === uri || !detection
    ? undefined
    : subjectCropForFraming( detection.crop, detection.confidence ) );

  const handleZoomCropChange = useCallback( ( newCrop: NormalizedCrop ) => {
    setPinchedUri( uri );
    applyGroupPhotosPinchCrop( uri, newCrop );
  }, [uri] );

  return (
    <DevicePhotoImage
      uri={uri}
      cellWidth={cellWidth}
      fitImage
      style={style}
      obsPhotosCount={mediaCount}
      onPress={onPress}
      // Two fingers pinch and pan the photo; the framing it's left at becomes
      // its crop, exactly as if it had been saved in the crop editor.
      zoomSourceUri={cropOriginalUri || uri}
      // The first crop copies the original to keep it, so zoomSourceUri
      // changes; the drawn photo doesn't, unless a GIF was made again from
      // another part of its video.
      zoomKey={photo.videoClip
        ? `${groupedPhotoKey( photo )}|${JSON.stringify( photo.videoClip )}`
        : groupedPhotoKey( photo )}
      zoomCrop={zoomCrop}
      // The crop editor bakes its brightness into the cropped file, but the
      // cell draws the untouched original, so the adjustment is redrawn here.
      zoomBrightness={cropOriginalUri
        ? getBrightness( uri ) ?? 1
        : 1}
      onZoomCropChange={croppable
        ? handleZoomCropChange
        : undefined}
      testID={`GroupPhotos.${uri}`}
    >
      {photo.isDuplicateUpload && (
        <DuplicateUploadBadge
          accessibilityLabel={duplicateLabel}
          className="absolute top-2 left-2 z-10"
          size={20}
          testID={`GroupPhotos.duplicateUpload.${uri}`}
        />
      )}
    </DevicePhotoImage>
  );
};

const GroupPhotoImage = ( {
  duplicateItem,
  editGif,
  isDuplicatingPhotos,
  isSelected,
  item,
  removeItem,
  separateItem,
  style,
  toggleSelected,
}: Props ) => {
  const { t } = useTranslation( );
  const photos = item.photos ?? [];
  const firstPhoto = photos[0];
  const mediaUri = firstPhoto?.image.uri ?? item.soundUri;
  const mediaKey = firstPhoto
    ? groupedPhotoKey( firstPhoto )
    : item.soundUri;
  const [photoIndex, setPhotoIndex] = useState( 0 );
  const [prevMediaKey, setPrevMediaKey] = useState( mediaKey );

  // Reset the pager when a recycled cell lands on a different observation
  if ( prevMediaKey !== mediaKey ) {
    setPrevMediaKey( mediaKey );
    setPhotoIndex( 0 );
  } else if ( photoIndex > 0 && photoIndex >= photos.length ) {
    // Removing the last page leaves the pager on the one before it. Without
    // this, undoing that removal would bring back an index the pager isn't on.
    setPhotoIndex( Math.max( photos.length - 1, 0 ) );
  }

  // The photo the remove button acts on: the page in view. A sound's cell
  // draws no photo, so there the button removes the whole item.
  const currentPhoto = item.soundUri
    ? undefined
    : photos[photoIndex];

  // Still being copied out of the device library: the cell stands in for a
  // file the import hasn't written yet (see PhotoLibrary).
  const isPending = photos.length > 0 && photos.every( photo => photo.pending );

  const handlePress = useCallback(
    ( ) => toggleSelected( item ),
    [item, toggleSelected],
  );
  const mediaCount = photos.length;

  // Each grid cell carries its own separate/duplicate/remove buttons so the
  // action always applies to the photo it's drawn on, not to the selection.
  const separableItemCount = mediaCount + ( item.soundUri
    ? 1
    : 0 );
  const actionButtons = (
    <View cssInterop={false} style={groupPhotoStyles.actionButtons}>
      {separableItemCount > 1 && (
        <INatIconButton
          icon="separate"
          mode="contained"
          size={20}
          width={44}
          height={44}
          color={colors.white}
          backgroundColor={colors.darkGray}
          accessibilityLabel={t( "Separate-Photos" )}
          onPress={( ) => separateItem( item )}
          testID={`GroupPhotos.separate.${mediaUri}`}
        />
      )}
      {mediaCount > 0 && (
        <INatIconButton
          icon="copy"
          mode="contained"
          size={20}
          width={44}
          height={44}
          color={colors.white}
          backgroundColor={colors.darkGray}
          accessibilityLabel={t( "Duplicate-Photos" )}
          disabled={isDuplicatingPhotos}
          onPress={( ) => duplicateItem( item )}
          testID={`GroupPhotos.duplicate.${mediaUri}`}
        />
      )}
      <INatIconButton
        icon="trash-outline"
        mode="contained"
        size={20}
        width={44}
        height={44}
        color={colors.white}
        backgroundColor={colors.warningRed}
        accessibilityLabel={currentPhoto
          ? t( "Delete-photo" )
          : t( "Remove-Photos" )}
        onPress={( ) => removeItem( item, currentPhoto )}
        testID={`GroupPhotos.remove.${mediaUri}`}
      />
    </View>
  );

  // In a corner of its own: a small cell has no room for a fourth button in
  // the row
  const editGifButton = editGif && currentPhoto && canEditVideoGif( currentPhoto ) && (
    <View cssInterop={false} style={groupPhotoStyles.topLeftButton}>
      <INatIconButton
        icon="sliders"
        mode="contained"
        size={20}
        width={44}
        height={44}
        color={colors.white}
        backgroundColor={colors.darkGray}
        accessibilityLabel={t( "Edit-GIF" )}
        onPress={( ) => editGif( currentPhoto )}
        testID={`GroupPhotos.editGif.${currentPhoto.image.uri}`}
      />
    </View>
  );

  // Same selection treatment as combining observations in My Observations
  const selectedOverlay = isSelected && (
    <View
      cssInterop={false}
      pointerEvents="none"
      style={groupPhotoStyles.selectedOverlay}
    >
      <INatIcon name="checkmark-circle" size={22} color={String( colors.inatGreen )} />
    </View>
  );

  const cellWidth = typeof style?.width === "number"
    ? style.width
    : 0;

  const renderPhoto = useCallback( ( photo: PhotoItem ) => (
    <GroupPhotoCell
      photo={photo}
      cellWidth={cellWidth}
      style={style}
      mediaCount={mediaCount}
      onPress={handlePress}
      duplicateLabel={t( "Duplicate-photo-indicator" )}
    />
  ), [cellWidth, handlePress, mediaCount, style, t] );

  const renderCarouselItem = useCallback(
    ( { item: photo }: { item: object } ) => renderPhoto( photo as PhotoItem ),
    [renderPhoto],
  );

  // A photo the import is still copying shows the device library's own
  // thumbnail, so the grid is populated from the moment it opens; there is no
  // local file to draw at full resolution until the copy lands. Nothing can
  // be done to it yet — combining, cropping and removing all act on a file
  // that doesn't exist — so it draws no buttons and doesn't respond to a tap.
  if ( isPending ) {
    return (
      <View className="relative">
        <DevicePhotoImage
          uri={firstPhoto?.image.uri}
          cellWidth={cellWidth}
          fitImage
          style={style}
          testID={`GroupPhotos.pending.${mediaUri}`}
        />
        <View className="absolute inset-0 items-center justify-center bg-black/20">
          <ActivityIndicator />
        </View>
      </View>
    );
  }

  if ( item.soundUri ) {
    return (
      <View className="relative">
        <Pressable
          accessibilityRole="button"
          onPress={handlePress}
          testID={`GroupPhotos.${mediaUri}`}
        >
          <View
            className="items-center justify-center bg-lightGray"
            style={style}
          >
            <INatIcon name="sound" size={32} color={colors.darkGray} />
          </View>
        </Pressable>
        {selectedOverlay}
        <View cssInterop={false} style={groupPhotoStyles.topLeftButton}>
          <SoundPlayButton
            uri={item.soundUri}
            mode="contained"
            size={20}
            color={colors.white}
            backgroundColor={colors.darkGray}
            testID={`GroupPhotos.playSound.${item.soundUri}`}
          />
        </View>
        {actionButtons}
      </View>
    );
  }

  // A group of photos pages horizontally so every photo in it can be seen (and
  // cropped) without separating them first.
  return (
    <View cssInterop={false} style={groupPhotoStyles.relative}>
      {mediaCount > 1
        ? (
          <>
            <Carousel
              key={mediaKey}
              data={photos}
              renderItem={renderCarouselItem}
              keyExtractor={photo => groupedPhotoKey( photo as PhotoItem )}
              style={style}
              // Each page carries its own subject detection and thumbnail
              // work, so only the pages next to the visible one are mounted
              initialNumToRender={1}
              windowSize={3}
              onSlideScroll={setPhotoIndex}
              testID={`GroupPhotos.carousel.${mediaUri}`}
            />
            <View cssInterop={false} style={groupPhotoStyles.carouselDots}>
              <CarouselDots
                length={mediaCount}
                index={Math.min( photoIndex, mediaCount - 1 )}
              />
            </View>
          </>
        )
        : firstPhoto && renderPhoto( firstPhoto )}
      {selectedOverlay}
      {editGifButton}
      {actionButtons}
    </View>
  );
};

// Memoized: the grid re-renders whenever Group Photos changes (a photo
// landing, a crop saved, a photo removed), and a cell whose group, selection
// and handlers are unchanged has nothing new to draw.
export default memo( GroupPhotoImage );
