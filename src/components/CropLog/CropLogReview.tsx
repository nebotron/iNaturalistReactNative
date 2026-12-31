import { Body2, Button } from "components/SharedComponents";
import { holdFullSizeImages } from "components/SharedComponents/CachedImage";
import ImageCropView from "components/SharedComponents/ImageCrop/ImageCropView";
import { View } from "components/styledComponents";
import React, {
  useEffect, useMemo, useRef, useState,
} from "react";
import { ActivityIndicator, StyleSheet } from "react-native";
import { countUnsentAnimalCrops } from "sharedHelpers/animalCropLog";
import { getCropLogDetection, visibleCrop } from "sharedHelpers/cropLogReview";
import { flushFirebaseWrites } from "sharedHelpers/firebaseBatch";
import { countUnsentImportCrops } from "sharedHelpers/importCropSamples";
import { log } from "sharedHelpers/logger";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { isSameCrop, squareAroundCrops } from "sharedHelpers/normalizedCropTypes";
import { useTranslation } from "sharedHooks";
import colors from "styles/tailwindColors";

import { DETECTOR_COLOR, LABEL_COLOR } from "./boxColors";
import type { CropLogEntry } from "./useCropLogRanking";
import usePreparedPhotos from "./usePreparedPhotos";

const logger = log.extend( "CropLogReview" );

// The photo shown and the ones prepared after it
const QUEUE_LENGTH = 6;

const styles = StyleSheet.create( {
  progress: {
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
} );

interface Props {
  // Labels checked against the detector so far, out of total
  checked: number;
  total: number;
  // Least likely first. One confirmed or deleted leaves these.
  entries: CropLogEntry[];
  onConfirm: ( url: string, crop: NormalizedCrop ) => void;
  onDelete: ( url: string ) => void;
}

// Steps through crop log labels in the cropper, as a bulk crop does
const CropLogReview = ( {
  checked, total, entries, onConfirm, onDelete,
}: Props ) => {
  const { t } = useTranslation( );
  const [skipped, setSkipped] = useState<string[]>( [] );
  // Chosen once: the ranking changes while labels are still being checked, and
  // neither the photo on screen nor the ones prepared to follow should
  const [queue, setQueue] = useState<string[]>( [] );
  const byUrl = useMemo(
    ( ) => new Map( entries
      .filter( ( { url } ) => !skipped.includes( url ) )
      .map( entry => [entry.url, entry] ) ),
    [entries, skipped],
  );
  const nextQueue = [...new Set( [
    ...queue.filter( url => byUrl.has( url ) ),
    ...byUrl.keys( ),
  ] )].slice( 0, QUEUE_LENGTH );
  if ( nextQueue.join( "\n" ) !== queue.join( "\n" ) ) setQueue( nextQueue );

  const queued = useMemo( ( ) => queue.flatMap( url => byUrl.get( url ) ?? [] ), [byUrl, queue] );
  const prepared = usePreparedPhotos( queued );
  const [entry, next] = queued;
  const photo = entry && prepared[entry.url];
  const nextUri = next && prepared[next.url]?.displayUri;
  // Decoded ahead, so it's there as soon as this one is done
  const warmUris = useMemo( ( ) => ( nextUri
    ? [nextUri]
    : [] ), [nextUri] );
  useEffect( ( ) => holdFullSizeImages( ), [] );

  // Opens framed on both the label and what the detector found
  const { boxes, framing } = useMemo( ( ) => {
    if ( !entry || !photo ) return { boxes: [], framing: null };
    const detection = getCropLogDetection( entry.url );
    const shown = [
      ...( detection
        ? [{ crop: visibleCrop( detection.crop ), color: DETECTOR_COLOR }]
        : [] ),
      { crop: visibleCrop( entry ), color: LABEL_COLOR },
    ];
    return {
      boxes: shown,
      framing: squareAroundCrops( shown.map( box => box.crop ), photo.size.w, photo.size.h ),
    };
  }, [entry, photo] );

  const labels = useMemo( ( ) => ( {
    confirm: t( "SAVE-CROP" ),
    delete: t( "Delete-entry" ),
    instructions: t( "CROP-DRAG-HINT" ),
  } ), [t] );

  // Sent on leaving rather than up to a minute later, and logged with anything
  // Firebase still hasn't confirmed, as failed writes are otherwise silent
  const counts = useRef( { kept: 0, moved: 0, deleted: 0 } );
  useEffect( ( ) => {
    const { current } = counts;
    return ( ) => {
      if ( current.kept + current.moved + current.deleted === 0 ) return;
      void flushFirebaseWrites( ).then( ( ) => logger.infoWithExtra( "crop_log_review", {
        ...current,
        unsent: countUnsentAnimalCrops( ),
        // These wait for Wi-Fi
        unsentImports: countUnsentImportCrops( ),
      } ) );
    };
  }, [] );

  // Saved again though it's the same, so Firebase has every label reviewed
  const keepLabel = ( ) => {
    if ( !entry ) return;
    counts.current.kept += 1;
    onConfirm( entry.url, entry );
  };

  const handleConfirm = ( crop: NormalizedCrop ) => {
    if ( !entry || !photo ) return;
    const { w, h } = photo.size;
    // Framed on just the label, as when the detector's box is inside it
    if ( isSameCrop( crop, squareAroundCrops( [visibleCrop( entry )], w, h ) ) ) {
      keepLabel( );
      return;
    }
    counts.current.moved += 1;
    onConfirm( entry.url, crop );
  };

  const handleDelete = ( ) => {
    if ( !entry ) return;
    counts.current.deleted += 1;
    onDelete( entry.url );
  };

  const checking = checked < total;

  return (
    <View className="flex-1 bg-black">
      {entry && photo && (
        <ImageCropView
          sourceUri={photo.displayUri}
          imageWidth={photo.size.w}
          imageHeight={photo.size.h}
          initialCrop={framing}
          labels={labels}
          brightnessLogKey={entry.url}
          warmUris={warmUris}
          onConfirm={handleConfirm}
          onDelete={handleDelete}
          hideUploadSize
          boxes={boxes}
          acceptBox={{
            color: LABEL_COLOR,
            label: t( "Keep-ground-truth-crop" ),
            onPress: keepLabel,
          }}
        />
      )}
      {entry && photo === null && (
        <View className="flex-1 justify-center p-4">
          <Body2 className="mb-4 text-white">{t( "Could-not-open-this-photo-to-crop-it" )}</Body2>
          <Button
            className="mb-4"
            level="focus"
            onPress={( ) => setSkipped( urls => [...urls, entry.url] )}
            text={t( "Next" )}
          />
          <Button level="warning" onPress={handleDelete} text={t( "Delete-entry" )} />
        </View>
      )}
      {( entry
        ? photo === undefined
        : checking ) && (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.white} />
        </View>
      )}
      {!entry && !checking && (
        <View className="flex-1 items-center justify-center p-10">
          <Body2 className="text-white">{t( "All-crop-log-labels-reviewed" )}</Body2>
        </View>
      )}
      {/* Over the cropper rather than above it: this comes and goes as photos are
          checked, which would otherwise resize the cropper and move the photo */}
      {checking && (
        <View pointerEvents="none" style={styles.progress} testID="CropLogReview.progress">
          <Body2 className="p-2 text-center text-white">
            {t( "Checked-X-of-Y-labels", { checked, total } )}
          </Body2>
        </View>
      )}
    </View>
  );
};

export default CropLogReview;
