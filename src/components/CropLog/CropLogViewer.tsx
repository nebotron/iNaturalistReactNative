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

import type { CropLogEntry } from "./useCropLogRanking";
import useCropLogRanking from "./useCropLogRanking";

const LABEL_COLOR = "#22c55e";
const DETECTOR_COLOR = "#eab308";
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

type SortMode = "recent" | "leastLikely";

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
  // Only while ranking, where it takes the label out of the list
  onKeep?: ( entry: CropLogEntry ) => void;
  onUseDetected: ( url: string, crop: NormalizedCrop ) => void;
}

const Row = ( {
  entry, onDelete, onEdit, onKeep, onUseDetected,
}: RowProps ) => {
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
        {onKeep && (
          <INatIconButton
            accessibilityLabel={t( "Keep-label" )}
            backgroundColor={BUTTON_BACKGROUND}
            color="white"
            icon="checkmark-circle"
            mode="contained"
            onPress={( ) => onKeep( entry )}
            size={22}
          />
        )}
        {detection && detection.confidence > 0 && (
          <INatIconButton
            accessibilityLabel={t( "Use-AI-crop" )}
            backgroundColor={BUTTON_BACKGROUND}
            color="white"
            icon="sparkly-label"
            mode="contained"
            onPress={( ) => onUseDetected( entry.url, detection.crop )}
            size={22}
          />
        )}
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

interface ListHeaderProps {
  count: number;
  // Labels checked so far, while there are more to check
  checked?: number;
}

const ListHeader = ( { count, checked }: ListHeaderProps ) => {
  const { t } = useTranslation( );
  return (
    <View className="p-4 border-b border-lightGray">
      <Text className="text-sm font-bold mb-2">
        {t( "X-entries", { count } )}
      </Text>
      {checked !== undefined && (
        <Text className="text-xs text-gray-500 mb-2">
          {t( "Checked-X-of-Y-labels", { checked, total: count } )}
        </Text>
      )}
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
  const [sortMode, setSortMode] = useState<SortMode>( "recent" );
  const ranking = sortMode === "leastLikely";
  const {
    checked, confirm, onScroll, ranked, restart,
  } = useCropLogRanking( entries, ranking && isFocused );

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

  const handleUseDetected = useCallback( ( url: string, crop: NormalizedCrop ) => (
    relabel( url, crop, getAnimalCrop( url )?.notForGrid )
  ), [relabel] );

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

  const handleKeep = useCallback(
    ( entry: CropLogEntry ) => confirm( entry.url, entry ),
    [confirm],
  );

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
        restart( );
        setSortMode( "leastLikely" );
      },
    },
  ];

  return (
    <View className="flex-1">
      {canRankCropLog( ) && <Tabs activeId={sortMode} tabs={tabs} />}
      <FlatList
        // Each order keeps its own place, starting from the top
        key={sortMode}
        data={ranking
          ? ranked
          : entries}
        keyExtractor={item => item.url}
        onScroll={ranking
          ? onScroll
          : undefined}
        renderItem={( { item } ) => (
          <Row
            entry={item}
            onDelete={handleDelete}
            onEdit={handleEdit}
            onKeep={ranking
              ? handleKeep
              : undefined}
            onUseDetected={handleUseDetected}
          />
        )}
        ListHeaderComponent={(
          <ListHeader
            checked={ranking && checked < entries.length
              ? checked
              : undefined}
            count={entries.length}
          />
        )}
        ListEmptyComponent={entries.length === 0
          ? ListEmpty
          : null}
      />
    </View>
  );
};

export default CropLogViewer;
