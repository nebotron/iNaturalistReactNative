import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { INatIconButton, Tabs } from "components/SharedComponents";
import CachedImage from "components/SharedComponents/CachedImage";
import { Text, View } from "components/styledComponents";
import type { TabStackParamList } from "navigation/types";
import React, {
  useCallback,
  useEffect,
  useState,
} from "react";
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import {
  deleteAnimalCrop,
  getAnimalCrop,
  getAnimalCropLogAsArray,
  saveAnimalCrop,
  subscribeAnimalCropLog,
} from "sharedHelpers/animalCropLog";
import type { CropLogDetection } from "sharedHelpers/cropLogReview";
import {
  canRankCropLog,
  detectForCropLog,
  getCropLogDetection,
  removeCropLogEntry,
  visibleCrop,
} from "sharedHelpers/cropLogReview";
import {
  deleteImportCrop,
  getImportCrops,
  isImportCropUri,
  recoverImportCropImages,
  relabelImportCrop,
  subscribeImportCrops,
} from "sharedHelpers/importCropSamples";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { computeCropStyles, squareAroundCrops } from "sharedHelpers/normalizedCropTypes";
import { useTranslation } from "sharedHooks";
import useStore from "stores/useStore";

import { DETECTOR_COLOR, LABEL_COLOR } from "./boxColors";
import CropLogReview from "./CropLogReview";
import type { CropLogEntry } from "./useCropLogRanking";
import useCropLogRanking from "./useCropLogRanking";

const WHOLE_PHOTO: NormalizedCrop = {
  x: 0, y: 0, w: 1, h: 1,
};

const styles = StyleSheet.create( {
  cropBox: {
    borderWidth: 2,
    position: "absolute",
  },
  buttons: {
    bottom: 8,
    flexDirection: "row",
    gap: 6,
    position: "absolute",
    right: 8,
  },
  legendBox: {
    borderWidth: 2,
    height: 10,
    marginRight: 5,
    width: 10,
  },
  spinner: {
    bottom: 18,
    left: 18,
    position: "absolute",
  },
} );

const BUTTON_BACKGROUND = "rgba(0, 0, 0, 0.6)";

const loadEntries = ( ): CropLogEntry[] => [...getAnimalCropLogAsArray( ), ...getImportCrops( )]
  .sort( ( a, b ) => b.savedAt - a.savedAt );

const handleDelete = ( url: string ) => {
  if ( isImportCropUri( url ) ) deleteImportCrop( url );
  removeCropLogEntry( url );
};

interface RowProps {
  entry: CropLogEntry;
  onDelete: ( url: string ) => void;
  onEdit: ( entry: CropLogEntry ) => void;
}

const Row = ( { entry, onDelete, onEdit }: RowProps ) => {
  const { t } = useTranslation( );
  const { width: screenWidth } = useWindowDimensions();
  const [detection, setDetection] = useState<CropLogDetection | null>(
    ( ) => getCropLogDetection( entry.url ),
  );
  const [detecting, setDetecting] = useState( !detection );

  useEffect( ( ) => {
    let cancelled = false;
    detectForCropLog( entry.url )
      .then( result => { if ( !cancelled ) setDetection( result ); } )
      .catch( ( ) => undefined )
      .finally( ( ) => { if ( !cancelled ) setDetecting( false ); } );
    return ( ) => { cancelled = true; };
  }, [entry.url] );

  // Framed on both boxes. The photo's shape isn't known until it's been
  // through the detector, so until then all of it fills the square.
  const label = visibleCrop( entry );
  const detected = detection && visibleCrop( detection.crop );
  const region = detection && detected
    ? squareAroundCrops( [label, detected], detection.width, detection.height )
    : WHOLE_PHOTO;
  const { imageStyle, wrapperStyle } = computeCropStyles(
    region,
    screenWidth,
    detection?.width ?? 1,
    detection?.height ?? 1,
  );

  const toRect = ( crop: NormalizedCrop ) => ( {
    height: crop.h * imageStyle.height,
    left: ( crop.x - region.x ) * imageStyle.width,
    top: ( crop.y - region.y ) * imageStyle.height,
    width: crop.w * imageStyle.width,
  } );

  return (
    <View style={{ height: screenWidth, width: screenWidth }}>
      <View style={wrapperStyle}>
        <CachedImage
          source={{ uri: entry.url }}
          style={imageStyle}
          resizeMode="fill"
          testID="CropLogViewer.photo"
        />
        <View
          pointerEvents="none"
          style={[styles.cropBox, { borderColor: LABEL_COLOR }, toRect( label )]}
        />
        {detected && (
          <View
            pointerEvents="none"
            style={[styles.cropBox, { borderColor: DETECTOR_COLOR }, toRect( detected )]}
          />
        )}
      </View>
      {detecting && (
        <ActivityIndicator size="small" style={styles.spinner} />
      )}
      <View style={styles.buttons}>
        <INatIconButton
          accessibilityLabel={t( "Crop-photo" )}
          backgroundColor={BUTTON_BACKGROUND}
          color="white"
          icon="crop"
          mode="contained"
          onPress={( ) => onEdit( entry )}
          size={22}
        />
        <INatIconButton
          accessibilityLabel={t( "Delete-entry" )}
          backgroundColor={BUTTON_BACKGROUND}
          color="red"
          icon="trash-outline"
          mode="contained"
          onPress={( ) => onDelete( entry.url )}
          size={22}
        />
      </View>
    </View>
  );
};

const ListHeader = ( { count }: { count: number } ) => {
  const { t } = useTranslation( );
  return (
    <View className="p-4 border-b border-lightGray">
      <Text className="text-sm font-bold mb-2">
        {t( "X-entries", { count } )}
      </Text>
      <View className="flex-row items-center">
        <View style={[styles.legendBox, { borderColor: LABEL_COLOR }]} />
        <Text className="text-xs text-gray-500 mr-4">{t( "Ground-truth" )}</Text>
        <View style={[styles.legendBox, { borderColor: DETECTOR_COLOR }]} />
        <Text className="text-xs text-gray-500">{t( "AI-detection" )}</Text>
      </View>
    </View>
  );
};

const ListEmpty = ( ) => {
  const { t } = useTranslation( );
  return (
    <View className="flex-1 items-center justify-center p-10">
      <Text className="text-gray-400">{t( "No-crop-log-entries-yet" )}</Text>
    </View>
  );
};

const CropLogViewer = ( ) => {
  const { t } = useTranslation( );
  const navigation = useNavigation<NativeStackNavigationProp<TabStackParamList>>( );
  const isFocused = useIsFocused( );
  // The app never reads the remote log back (write-only sync), so the viewer
  // shows this device's local log — the same entries it synced up.
  const [entries, setEntries] = useState<CropLogEntry[]>( loadEntries );
  const sortMode = useStore( state => state.layout.cropLogSort );
  const setSortMode = useStore( state => state.layout.setCropLogSort );
  const canRank = canRankCropLog( );
  const ranking = canRank && sortMode === "leastLikely";
  const {
    checking, confirm, ranked, refresh,
  } = useCropLogRanking( entries, ranking && isFocused );

  // Dragging a photo in the cropper from the screen's edge would leave
  useEffect( ( ) => {
    navigation.setOptions( { gestureEnabled: !ranking } );
  }, [navigation, ranking] );

  useEffect( ( ) => {
    const reload = ( ) => setEntries( loadEntries( ) );
    const unsubscribers = [subscribeAnimalCropLog( reload ), subscribeImportCrops( reload )];
    void recoverImportCropImages( );
    return ( ) => unsubscribers.forEach( unsubscribe => unsubscribe( ) );
  }, [] );

  const relabel = useCallback( ( url: string, crop: NormalizedCrop, notForGrid?: boolean ) => {
    const label = visibleCrop( crop );
    if ( isImportCropUri( url ) ) {
      relabelImportCrop( url, label );
      // Only there for the editor
      deleteAnimalCrop( url );
    } else {
      saveAnimalCrop( url, label, { notForGrid } );
    }
    confirm( url, label );
  }, [confirm] );

  const handleEdit = useCallback( ( entry: CropLogEntry ) => {
    const { url } = entry;
    // Where the editor looks for the label to open on
    if ( isImportCropUri( url ) ) saveAnimalCrop( url, entry );
    const notForGrid = getAnimalCrop( url )?.notForGrid;
    navigation.navigate( "ImageCropEditor", {
      imageUri: url,
      context: "observationEdit",
      cvOnly: true,
      onCropSaved: ( ) => {
        // The editor marks its crops as not for the grid, but correcting a
        // label doesn't change where it's used
        const saved = getAnimalCrop( url );
        if ( saved ) relabel( url, saved, notForGrid );
      },
    } );
  }, [navigation, relabel] );

  const handleReviewed = useCallback( ( url: string, crop: NormalizedCrop ) => {
    relabel( url, crop, getAnimalCrop( url )?.notForGrid );
  }, [relabel] );

  const tabs = [
    {
      id: "recent",
      text: t( "Recent--crop-log-sort" ),
      onPress: ( ) => setSortMode( "recent" ),
    },
    {
      id: "leastLikely",
      text: t( "Least-likely--crop-log-sort" ),
      onPress: ( ) => {
        refresh( );
        setSortMode( "leastLikely" );
      },
    },
  ];

  return (
    <View className="flex-1">
      {canRank && <Tabs activeId={sortMode} tabs={tabs} />}
      {ranking && entries.length > 0
        ? (
          <CropLogReview
            checking={checking}
            entries={ranked}
            onConfirm={handleReviewed}
            onDelete={handleDelete}
          />
        )
        : (
          <FlatList
            data={entries}
            keyExtractor={item => item.url}
            renderItem={( { item } ) => (
              <Row entry={item} onDelete={handleDelete} onEdit={handleEdit} />
            )}
            ListHeaderComponent={<ListHeader count={entries.length} />}
            ListEmptyComponent={ListEmpty}
          />
        )}
    </View>
  );
};

export default CropLogViewer;
