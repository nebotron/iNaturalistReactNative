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
  Alert,
  FlatList,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import {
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
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { useTranslation } from "sharedHooks";

import type { CropLogEntry } from "./useCropLogRanking";
import useCropLogRanking from "./useCropLogRanking";

const LABEL_COLOR = "#22c55e";
const DETECTOR_COLOR = "#eab308";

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

interface RowProps {
  entry: CropLogEntry;
  onDelete: ( url: string ) => void;
  onEdit: ( url: string ) => void;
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

  const displayWidth = screenWidth;
  const displayHeight = detection
    ? ( detection.height / detection.width ) * screenWidth
    : screenWidth;

  const toRect = ( crop: NormalizedCrop ) => {
    const visible = visibleCrop( crop );
    return {
      height: visible.h * displayHeight,
      left: visible.x * displayWidth,
      top: visible.y * displayHeight,
      width: visible.w * displayWidth,
    };
  };

  return (
    <View style={{ height: displayHeight, width: displayWidth }}>
      <CachedImage
        source={{ uri: entry.url }}
        style={{ height: displayHeight, width: displayWidth }}
        resizeMode="fill"
      />
      <View
        pointerEvents="none"
        style={[styles.cropBox, { borderColor: LABEL_COLOR }, toRect( entry )]}
      />
      {detection && (
        <View
          pointerEvents="none"
          style={[styles.cropBox, { borderColor: DETECTOR_COLOR }, toRect( detection.crop )]}
        />
      )}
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
          onPress={( ) => onEdit( entry.url )}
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
  const [entries, setEntries] = useState<CropLogEntry[]>( ( ) => getAnimalCropLogAsArray( ) );
  const [sortMode, setSortMode] = useState<SortMode>( "recent" );
  const ranking = sortMode === "leastLikely";
  const {
    checked, confirm, onScroll, ranked, restart,
  } = useCropLogRanking( entries, ranking && isFocused );

  useEffect( ( ) => subscribeAnimalCropLog(
    ( ) => setEntries( getAnimalCropLogAsArray( ) ),
  ), [] );

  const handleDelete = useCallback( ( url: string ) => {
    Alert.alert(
      t( "Delete-entry" ),
      t( "Remove-this-crop-from-the-log" ),
      [
        { style: "cancel", text: t( "Cancel" ) },
        {
          onPress: ( ) => removeCropLogEntry( url ),
          style: "destructive",
          text: t( "Delete" ),
        },
      ],
    );
  }, [t] );

  const relabel = useCallback( ( url: string, crop: NormalizedCrop, notForGrid?: boolean ) => {
    const label = visibleCrop( crop );
    saveAnimalCrop( url, label, { notForGrid } );
    confirm( url, label );
  }, [confirm] );

  const handleUseDetected = useCallback( ( url: string, crop: NormalizedCrop ) => (
    relabel( url, crop, getAnimalCrop( url )?.notForGrid )
  ), [relabel] );

  const handleEdit = useCallback( ( url: string ) => {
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
