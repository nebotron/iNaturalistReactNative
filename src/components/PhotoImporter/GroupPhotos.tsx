import { useNavigation } from "@react-navigation/native";
import type {
  FlashListProps, FlashListRef, ListRenderItem, ViewToken,
} from "@shopify/flash-list";
import {
  ActivityIndicator,
  Body2,
  CustomFlashList,
  INatIconButton,
} from "components/SharedComponents";
import { groupCropResumeParams } from "components/SharedComponents/ImageCrop/groupCropResume";
import { preloadGroupedPhoto } from "components/SharedComponents/ImageCrop/keepCropPreloads";
import { SharedStackViewWrapper } from "components/SharedComponents/ViewWrapper";
import { View } from "components/styledComponents";
import React, {
  useCallback, useEffect, useMemo, useRef,
} from "react";
import { noteCropRequested } from "sharedHelpers/imageCropPreload";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { useGridLayout, useTranslation } from "sharedHooks";
import useStore from "stores/useStore";
import { getShadow } from "styles/global";
import colors from "styles/tailwindColors";

import GroupPhotoImage from "./GroupPhotoImage";
import groupedPhotoKey from "./helpers/groupedPhotoKey";
import flattenAndOrderSelectedPhotos from "./helpers/groupPhotoHelpers";

const DROP_SHADOW = getShadow( { offsetHeight: -2 } );

// Small enough for all seven to fit across a phone
const BUTTON_SIZE = 46;

// Button plus the toolbar's vertical padding
const TOOLBAR_HEIGHT = BUTTON_SIZE + 24;

// The rotate-right glyph turned to point back, so it reads as undo
const UNDO_ICON_STYLE = { transform: [{ scaleX: -1 }] };

interface PhotoItem {
  image: {
    uri: string;
    key?: string;
    cropOriginalUri?: string;
    crop?: NormalizedCrop;
  };
  pending?: boolean;
}

interface Item {
  photos?: PhotoItem[];
  soundUri?: string;
}

interface Props {
  byTaxon?: boolean;
  canUndo?: boolean;
  clearSelection: ( ) => void;
  combinePhotos: ( ) => void;
  discardImport: ( ) => void;
  duplicateItem: ( item: Item ) => void;
  editGif?: ( photo: PhotoItem ) => void;
  flashListRef?: React.RefObject<FlashListRef<Item> | null>;
  groupedPhotos: Item[];
  isCreatingObservations?: boolean;
  isDuplicatingPhotos?: boolean;
  // Still working out what the photos are of, to sort them by it
  isPredictingTaxa?: boolean;
  navBasedOnUserSettings: ( ) => void;
  onScroll?: FlashListProps<Item>["onScroll"];
  onViewableItemsChanged?: ( info: {
    viewableItems: ViewToken<Item>[];
    changed: ViewToken<Item>[];
  } ) => void;
  // How many cells are still standing in for photos the import is copying
  pendingCount?: number;
  removeItem: ( item: Item, photo?: PhotoItem ) => void;
  selectAllPhotos: ( ) => void;
  selectedObservations: Item[];
  separateItem: ( item: Item ) => void;
  toggleByTaxon: ( ) => void;
  toggleSelected: ( item: Item ) => void;
  undo?: ( ) => void;
}

const GroupPhotos = ( {
  byTaxon = false,
  canUndo = false,
  clearSelection,
  combinePhotos,
  discardImport,
  duplicateItem,
  editGif,
  flashListRef,
  groupedPhotos,
  isCreatingObservations,
  isDuplicatingPhotos,
  isPredictingTaxa = false,
  navBasedOnUserSettings,
  onScroll,
  onViewableItemsChanged,
  pendingCount = 0,
  removeItem,
  selectAllPhotos,
  selectedObservations,
  separateItem,
  toggleByTaxon,
  toggleSelected,
  undo,
}: Props ) => {
  const { t } = useTranslation( );
  const navigation = useNavigation( );
  const {
    flashListStyle,
    gridItemStyle,
    numColumns,
  } = useGridLayout( undefined, "fullWidth" );
  // Keyed on the media itself, never the index: mixing the index in gave every
  // item below a deleted one a brand new key, so the whole rest of the grid was
  // treated as new items and recycled onto different photos at once.
  const extractKey = ( item: Item ) => (
    item.photos?.[0]
      ? groupedPhotoKey( item.photos[0] )
      : item.soundUri ?? ""
  );

  const noObsSelected = selectedObservations.length === 0;
  const oneObsSelected = selectedObservations.length === 1;
  // In grid order (newest first), not tap order, so the cropper walks the
  // photos in the same order the grid shows them. A photo the import is still
  // copying has no file to open in the cropper yet.
  const selectedPhotos = useMemo(
    ( ) => flattenAndOrderSelectedPhotos(
      groupedPhotos.filter( group => selectedObservations.includes( group ) ),
    ).filter( photo => !photo.pending ),
    [groupedPhotos, selectedObservations],
  );
  const selectedPhotoUris = useMemo(
    ( ) => selectedPhotos.map( photo => photo.image.uri ),
    [selectedPhotos],
  );
  // A crop left part way resumes where it was, unless the user has since
  // selected photos it wasn't going to show
  const groupCropResume = useStore( state => state.groupCropResume );
  const resume = useMemo( ( ) => {
    const found = groupCropResumeParams( groupCropResume, groupedPhotos );
    const selected = new Set( selectedPhotoUris );
    return found && ( !selected.size || found.remainingUris.every( uri => selected.has( uri ) ) )
      ? found.params
      : null;
  }, [groupCropResume, groupedPhotos, selectedPhotoUris] );
  const canCropSelectedPhotos = selectedPhotoUris.length > 0 || !!resume;

  // Preload the first selected image as soon as it's selected so its data is
  // usually ready by the time the user taps crop: the grid's first photos are
  // kept prepared already (keepCropPreloads), but a selection can start
  // anywhere. The remaining images are preloaded by ImageCropEditor once the
  // first is ready, so their loads don't contend with the first image's.
  // Preloads are cached and deduped, so re-running on selection changes is cheap.
  useEffect( ( ) => {
    const [firstPhoto] = selectedPhotos;
    if ( firstPhoto ) {
      preloadGroupedPhoto( firstPhoto.image.uri, groupedPhotos ).catch( ( ) => null );
    }
  }, [groupedPhotos, selectedPhotos] );

  // Read through a ref so the viewability callback stays stable; FlashList
  // treats a changed onViewableItemsChanged as a fresh viewability config.
  const onViewableItemsChangedRef = useRef( onViewableItemsChanged );
  useEffect( ( ) => {
    onViewableItemsChangedRef.current = onViewableItemsChanged;
  }, [onViewableItemsChanged] );

  const handleViewableItemsChanged = useCallback( ( info: {
    viewableItems: ViewToken<Item>[];
    changed: ViewToken<Item>[];
  } ) => {
    onViewableItemsChangedRef.current?.( info );
  }, [] );

  // Cropping walks the selected photos one at a time in the full-screen
  // cropper: the first opens immediately and the rest queue behind it, so the
  // checkmark advances to the next photo instead of returning to the grid.
  const cropSelectedPhotos = useCallback( ( ) => {
    noteCropRequested( );
    if ( resume ) {
      navigation.navigate( "ImageCropEditor", { ...resume, onCropSaved: clearSelection } );
      return;
    }
    if ( selectedPhotoUris.length === 0 ) {
      return;
    }
    const [firstUri, ...remainingUris] = selectedPhotoUris;
    navigation.navigate( "ImageCropEditor", {
      imageUri: firstUri,
      pendingImageUris: remainingUris.length > 0
        ? remainingUris
        : undefined,
      context: "groupPhotos",
      onCropSaved: clearSelection,
    } );
  }, [clearSelection, navigation, resume, selectedPhotoUris] );

  const allPhotosSelected = groupedPhotos.length > 0
    && selectedObservations.length === groupedPhotos.length;

  const toggleSelectAll = useCallback( ( ) => {
    if ( allPhotosSelected ) {
      clearSelection( );
    } else {
      selectAllPhotos( );
    }
  }, [allPhotosSelected, clearSelection, selectAllPhotos] );

  const renderItem: ListRenderItem<Item> = useCallback( ( { item } ) => (
    <GroupPhotoImage
      duplicateItem={duplicateItem}
      editGif={editGif}
      isDuplicatingPhotos={isDuplicatingPhotos}
      isSelected={selectedObservations.includes( item )}
      item={item}
      removeItem={removeItem}
      separateItem={separateItem}
      style={gridItemStyle}
      toggleSelected={toggleSelected}
    />
  ), [
    duplicateItem,
    editGif,
    gridItemStyle,
    isDuplicatingPhotos,
    removeItem,
    selectedObservations,
    separateItem,
    toggleSelected,
  ] );

  // The grid opens on placeholder cells while the photos are copied off the
  // device, so say what the cells that haven't filled in yet are waiting for.
  const headerComponent = useMemo( ( ) => ( pendingCount > 0
    ? (
      <View className="flex-row items-center gap-2 px-4 py-2">
        <ActivityIndicator size={16} />
        <Body2>{t( "Importing-X-photos", { count: pendingCount } )}</Body2>
      </View>
    )
    : null ), [pendingCount, t] );

  const extraData = {
    selectedObservations,
  };

  // Leave exactly enough room for the floating toolbar, so the last photo
  // ends at the toolbar's top edge instead of above a blank gap
  const listStyle = useMemo( ( ) => ( {
    ...flashListStyle,
    paddingBottom: groupedPhotos.length > 0
      ? TOOLBAR_HEIGHT
      : 0,
  } ), [flashListStyle, groupedPhotos.length] );

  return (
    <SharedStackViewWrapper>
      <CustomFlashList
        ListHeaderComponent={headerComponent}
        contentContainerStyle={listStyle}
        data={groupedPhotos}
        extraData={extraData}
        key={numColumns}
        keyExtractor={extractKey}
        numColumns={numColumns}
        onScroll={onScroll}
        onViewableItemsChanged={handleViewableItemsChanged}
        ref={flashListRef}
        renderItem={renderItem}
        testID="GroupPhotos.list"
      />
      {groupedPhotos.length > 0 && (
        <View
          className="absolute bottom-0 w-full bg-white z-50 items-center px-2 pt-2 pb-4"
          style={DROP_SHADOW}
        >
          <View className="flex-row w-full">
            <View className="flex-1 items-center">
              <INatIconButton
                icon="close"
                mode="contained"
                size={24}
                width={BUTTON_SIZE}
                height={BUTTON_SIZE}
                color={colors.white}
                backgroundColor={colors.darkGray}
                accessibilityLabel={t( "DISCARD" )}
                onPress={discardImport}
                testID="GroupPhotos.discard"
              />
            </View>
            <View className="flex-1 items-center">
              <INatIconButton
                icon="rotate-right"
                mode="contained"
                size={24}
                width={BUTTON_SIZE}
                height={BUTTON_SIZE}
                color={colors.white}
                backgroundColor={colors.darkGray}
                accessibilityLabel={t( "Undo-last-change" )}
                disabled={!canUndo || !undo}
                onPress={undo}
                style={UNDO_ICON_STYLE}
                testID="GroupPhotos.undo"
              />
            </View>
            <View className="flex-1 items-center">
              <INatIconButton
                icon="taxon-tree"
                mode="contained"
                size={24}
                width={BUTTON_SIZE}
                height={BUTTON_SIZE}
                color={colors.white}
                backgroundColor={byTaxon
                  ? colors.inatGreen
                  : colors.darkGray}
                accessibilityLabel={byTaxon
                  ? t( "Sort-photos-by-date" )
                  : t( "Sort-photos-by-taxon" )}
                onPress={toggleByTaxon}
                testID="GroupPhotos.sortByTaxon"
              >
                {isPredictingTaxa && <ActivityIndicator size={24} color={colors.white} />}
              </INatIconButton>
            </View>
            <View className="flex-1 items-center">
              <INatIconButton
                icon="check"
                mode="contained"
                size={24}
                width={BUTTON_SIZE}
                height={BUTTON_SIZE}
                color={colors.white}
                backgroundColor={colors.darkGray}
                accessibilityLabel={allPhotosSelected
                  ? t( "Deselect-all-photos" )
                  : t( "Select-all-photos" )}
                onPress={toggleSelectAll}
                testID="GroupPhotos.selectAll"
              />
            </View>
            <View className="flex-1 items-center">
              <INatIconButton
                icon="crop"
                mode="contained"
                size={24}
                width={BUTTON_SIZE}
                height={BUTTON_SIZE}
                color={colors.white}
                backgroundColor={colors.darkGray}
                accessibilityLabel={t( "Crop-editor" )}
                disabled={!canCropSelectedPhotos}
                onPress={cropSelectedPhotos}
                testID="GroupPhotos.crop"
              />
            </View>
            <View className="flex-1 items-center">
              <INatIconButton
                icon="combine"
                mode="contained"
                size={24}
                width={BUTTON_SIZE}
                height={BUTTON_SIZE}
                color={colors.white}
                backgroundColor={colors.darkGray}
                accessibilityLabel={t( "Combine-Photos" )}
                disabled={noObsSelected || oneObsSelected}
                onPress={combinePhotos}
                testID="GroupPhotos.combine"
              />
            </View>
            <View className="flex-1 items-center">
              {isCreatingObservations
                ? <ActivityIndicator size={BUTTON_SIZE} />
                : (
                  <INatIconButton
                    icon="plus-bold"
                    mode="contained"
                    size={24}
                    width={BUTTON_SIZE}
                    height={BUTTON_SIZE}
                    color={colors.white}
                    backgroundColor={colors.inatGreen}
                    accessibilityLabel={t( "IMPORT-X-OBSERVATIONS", {
                      count: groupedPhotos.length,
                    } )}
                    // Importing now would build observations around photos whose
                    // files don't exist yet
                    disabled={pendingCount > 0}
                    onPress={navBasedOnUserSettings}
                    testID="GroupPhotos.next"
                  />
                )}
            </View>
          </View>
        </View>
      )}
    </SharedStackViewWrapper>
  );
};

export default GroupPhotos;
