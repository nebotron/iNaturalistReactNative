import type { SoundObservation } from "components/AudioId/audioIdModel";
import SoundContainer from "components/ObsDetailsSharedComponents/Media/SoundContainer";
import { View } from "components/styledComponents";
import React, {
  useCallback, useImperativeHandle, useMemo, useRef, useState,
} from "react";
import { Animated, StyleSheet } from "react-native";
import type { PanGesture } from "react-native-gesture-handler";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import type { CarouselRenderItem, ICarouselInstance } from "react-native-reanimated-carousel";
import Carousel from "react-native-reanimated-carousel";
import Photo from "realmModels/Photo";
import { saveAnimalCrop } from "sharedHelpers/animalCropLog";
import {
  imageZoomTransformToNormalizedCrop,
  imageZoomTransformToNormalizedRect,
} from "sharedHelpers/imageZoomTransformToCrop";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import useDeviceOrientation from "sharedHooks/useDeviceOrientation";
import useTranslation from "sharedHooks/useTranslation";

import CustomImageZoom, { SUBJECT_CROP_FRAME_FRACTION } from "./CustomImageZoom";
import OverlayIconButton from "./OverlayIconButton";
import type { SharedZoomableImageRef } from "./SharedZoomableImage";

interface PhotoItem {
  attribution?: string;
  id?: number;
  licenseCode?: string;
  localFilePath?: string;
  type: "photo";
  url: string;
}

interface SoundItem {
  file_url: string;
  hidden: boolean;
  type: "sound";
}

// Reads the part of a photo visible on screen, so actions outside the
// carousel (e.g. share in the header) can act on exactly what is shown.
export interface MainMediaDisplayRef {
  readVisibleCrop: ( uri: string ) => NormalizedCrop | undefined;
}

const styles = StyleSheet.create( {
  gestureHandlerRoot: { flex: 1 },
} );

interface Props {
  autoPlaySound?: boolean; // automatically start playing a sound when it is visible
  // Auto-frame each photo to its detected subject. Off by default so the
  // viewer never runs subject detection on the user's own images; only
  // enabled for other people's photos (Explore, taxon media, etc.). Own
  // images are still detected/cropped in the dedicated crop editor.
  autoDetectSubject?: boolean;
  // How far up from the bottom of the screen the photo buttons go, to clear
  // the home indicator and anything else drawn over the photo
  controlsBottom?: number;
  // The photo buttons fade with the rest of the viewer's controls
  controlsOpacity?: Animated.Value;
  controlsVisible?: boolean;
  editable?: boolean;
  horizontalScroll: React.Ref<ICarouselInstance>;
  displayRef?: React.Ref<MainMediaDisplayRef>;
  onCropPhoto?: Function;
  onDeletePhoto: ( uri: string ) => void;
  onClose: ( ) => void;
  // A single tap on a photo
  onTapPhoto?: ( ) => void;
  onDeleteSound: ( uri: string ) => void;
  // Only offered for photos that exist locally and have not been uploaded, for now
  onCropLocalPhoto?: ( localFilePath: string ) => void;
  onRotatePhoto?: ( localFilePath: string ) => void;
  // crop is the part of the photo visible on screen, when it can be read.
  onSharePhoto?: ( uri: string, crop?: NormalizedCrop ) => void;
  photos: Omit<PhotoItem, "type">[];
  sounds?: Omit<SoundItem, "type">[];
  // The observation the sounds are of, for the graph under each
  soundObservation?: SoundObservation | null;
  selectedMediaIndex: number;
  setSelectedMediaIndex: ( index: number ) => void;
}

const MainMediaDisplay = ( {
  autoPlaySound,
  autoDetectSubject = false,
  controlsBottom = 0,
  controlsOpacity,
  controlsVisible = true,
  displayRef,
  editable,
  horizontalScroll,
  onCropPhoto,
  onDeletePhoto,
  onDeleteSound,
  onClose,
  onTapPhoto,
  onCropLocalPhoto,
  onRotatePhoto,
  onSharePhoto,
  photos,
  sounds = [],
  soundObservation,
  selectedMediaIndex,
  setSelectedMediaIndex,
}: Props ) => {
  const { t } = useTranslation( );
  const { screenWidth, screenHeight } = useDeviceOrientation( );
  const [zooming, setZooming] = useState( false );
  // Keyed by uri: every photo the carousel has rendered reports its size, so a
  // single slot would hold whichever neighbour loaded last.
  const imageDimensionsRef = useRef<Map<string, { width: number; height: number }>>( new Map( ) );
  const currentZoomRefRef = useRef<SharedZoomableImageRef | null>( null );
  const items = useMemo( ( ) => ( [
    ...photos.map( photo => ( { ...photo, type: "photo" as const } ) ),
    ...sounds.map( sound => ( { ...sound, type: "sound" as const } ) ),
  ] ), [photos, sounds] );

  // On the render right after a photo is removed, selectedMediaIndex can still
  // point at the deleted index
  const safeDefaultIndex = Math.max(
    0,
    Math.min( selectedMediaIndex, items.length - 1 ),
  );

  const deletePhotoLabel = t( "Delete-photo" );
  const deleteSoundLabel = t( "Delete-sound" );
  const cropPhotoLabel = t( "Crop-editor" );

  const handleInteractionEnd = useCallback( ( ) => {
    const currentIndex = selectedMediaIndex;
    if ( currentIndex >= photos.length ) return;

    const photo = photos[currentIndex];
    const photoUrl = Photo.displayLocalOrRemoteOriginalPhoto( photo );
    const zoomRef = currentZoomRefRef.current;
    const imageDims = imageDimensionsRef.current.get( photoUrl );

    if ( !zoomRef || !imageDims ) return;

    try {
      const transform = zoomRef.readTransform( );
      // Convert zoom transform to normalized crop (0-1 range)
      const crop = imageZoomTransformToNormalizedCrop(
        imageDims.width,
        imageDims.height,
        screenWidth,
        screenHeight,
        // Must match the framing fraction so a framed subject round-trips.
        Math.min( screenWidth, screenHeight ) * SUBJECT_CROP_FRAME_FRACTION,
        transform,
      );
      saveAnimalCrop( photoUrl, crop );
    } catch {
      // Silently fail if we can't read the transform or save the crop
    }
  }, [photos, selectedMediaIndex, screenWidth, screenHeight] );

  // The part of the photo inside the zoom viewport at its current pan and
  // zoom, so sharing shares exactly what is on screen.
  const readVisibleCrop = useCallback( ( uri: string ): NormalizedCrop | undefined => {
    const zoomRef = currentZoomRefRef.current;
    const imageDims = imageDimensionsRef.current.get( uri );
    const viewSize = zoomRef?.readViewSize( );
    return zoomRef && imageDims && viewSize
      ? imageZoomTransformToNormalizedRect(
        imageDims.width,
        imageDims.height,
        viewSize.width,
        viewSize.height,
        viewSize.width,
        viewSize.height,
        zoomRef.readTransform( ),
      )
      : undefined;
  }, [] );

  useImperativeHandle( displayRef, ( ) => ( { readVisibleCrop } ), [readVisibleCrop] );

  const handleSharePress = useCallback( ( uri: string ) => {
    onSharePhoto?.( uri, readVisibleCrop( uri ) );
  }, [onSharePhoto, readVisibleCrop] );

  const renderPhoto = ( photo: PhotoItem, photoIndex: number ) => {
    const uri = Photo.displayLocalOrRemoteOriginalPhoto( photo );
    const { localFilePath } = photo;
    // Editing is offered wherever the screen handles it, separately from
    // deleting for now, and only for photos that haven't been uploaded
    const canEditPhoto = ( !!onRotatePhoto || !!onCropLocalPhoto )
      && !photo.url
      && !!localFilePath;
    return (
      <View className="flex-1">
        <CustomImageZoom
          uri={uri}
          resetKey={uri}
          setZooming={setZooming}
          selectedMediaIndex={selectedMediaIndex}
          autoDetectSubject={autoDetectSubject}
          // Pinching here logs the framing, so reopening or paging back to this
          // photo shows it framed the way the user left it.
          restoreFramedCrop
          detectUri={uri}
          zoomRef={( ref: SharedZoomableImageRef | null ) => {
            if ( photoIndex === selectedMediaIndex ) {
              currentZoomRefRef.current = ref;
            }
          }}
          onSwipeToClose={onClose}
          onSingleTap={onTapPhoto}
          onImageDimensionsChange={dims => imageDimensionsRef.current.set( uri, dims )}
          onInteractionEnd={handleInteractionEnd}
        />
        <Animated.View
          style={[StyleSheet.absoluteFill, { opacity: controlsOpacity }]}
          pointerEvents={controlsVisible
            ? "box-none"
            : "none"}
        >
          {canEditPhoto && (
            <View className="absolute left-2 gap-[7px]" style={{ bottom: controlsBottom + 8 }}>
              {onRotatePhoto && (
                <OverlayIconButton
                  onPress={( ) => onRotatePhoto( localFilePath )}
                  icon="rotate-photo"
                  accessibilityLabel={t( "Rotate-photo" )}
                />
              )}
              {onCropLocalPhoto && (
                <OverlayIconButton
                  onPress={( ) => onCropLocalPhoto( localFilePath )}
                  icon="crop"
                  accessibilityLabel={t( "Crop-photo" )}
                />
              )}
            </View>
          )}
          {editable && (
            <View
              className="absolute right-2 flex-row items-center"
              style={{ bottom: controlsBottom + 8 }}
            >
              { onCropPhoto && (
                <OverlayIconButton
                  onPress={( ) => onCropPhoto( photo )}
                  icon="crop"
                  accessibilityLabel={cropPhotoLabel}
                  testID="EvidenceList.editSquareCrop"
                />
              ) }
              <OverlayIconButton
                onPress={( ) => onDeletePhoto(
                  Photo.getLocalPhotoUri( photo.localFilePath )
                  || photo.url,
                )}
                icon="trash-outline"
                accessibilityLabel={deletePhotoLabel}
              />
            </View>
          )}
          { editable && onSharePhoto && (
            <View className="absolute left-2" style={{ bottom: controlsBottom + 8 }}>
              <OverlayIconButton
                onPress={( ) => handleSharePress( uri )}
                icon="share"
                accessibilityLabel={t( "Share" )}
                testID="MediaViewer.shareButton"
              />
            </View>
          ) }
        </Animated.View>
      </View>
    );
  };

  const soundSwipeToCloseGesture = Gesture.Pan()
    .runOnJS( true )
    .maxPointers( 1 )
    // Activate only on a mostly-vertical downward drag
    .activeOffsetY( 15 )
    .failOffsetX( [-15, 15] )
    .onUpdate( ( { translationY, velocityY } ) => {
      if ( translationY > 50 && velocityY > 500 ) {
        // Close media viewer on swipe down
        onClose();
      }
    } );

  const renderSound = ( sound: SoundItem ) => (
    <GestureDetector gesture={soundSwipeToCloseGesture}>
      <View
        collapsable={false}
        className="flex-1 justify-center items-center"
      >
        <SoundContainer
          autoPlay={autoPlaySound}
          sizeClass="h-72 w-screen"
          sound={sound}
          observation={soundObservation}
          isVisible={items.indexOf( sound ) === selectedMediaIndex}
        />
        {
          editable && (
            <View className="absolute right-2" style={{ bottom: controlsBottom + 8 }}>
              <OverlayIconButton
                onPress={( ) => onDeleteSound( sound.file_url )}
                icon="trash-outline"
                accessibilityLabel={deleteSoundLabel}
              />
            </View>
          )
        }
      </View>
    </GestureDetector>
  );

  const renderItem: CarouselRenderItem<PhotoItem | SoundItem> = ( { item } ) => {
    if ( item.type === "photo" ) {
      // `item` is drawn from `items` (a freshly-mapped array), never from
      // `photos` itself, so `photos.indexOf(item)` can never match by
      // reference and always returns -1. `items` lists photos before
      // sounds in the same order as `photos`, so its index lines up.
      const photoIndex = items.indexOf( item );
      return renderPhoto( item as PhotoItem, photoIndex );
    }
    return renderSound( item as SoundItem );
  };

  // Must be stable: onConfigurePanGesture is a useMemo dependency inside the Carousel
  const onConfigurePanGesture = useCallback( ( panGesture: PanGesture ) => {
    panGesture
      // Page only on clearly horizontal drags; leave vertical intent as swipe-to-close
      .activeOffsetX( [-10, 10] )
      .failOffsetY( [-15, 15] )
      // A second finger means pinch-to-zoom do not pan
      .maxPointers( 1 );
  }, [] );

  return (
    <View className="flex-1">
      <GestureHandlerRootView style={styles.gestureHandlerRoot}>
        <Carousel
          // Include the item count in the key so the carousel fully
          // remounts when media is added or removed.
          key={`MediaViewerCarousel-${screenWidth}-${items.length}`}
          testID="MediaViewer.carousel"
          ref={horizontalScroll}
          data={items}
          renderItem={renderItem}
          defaultIndex={safeDefaultIndex}
          loop={false}
          width={screenWidth}
          // Disable scrolling when image is zooming
          enabled={!zooming}
          onSnapToItem={setSelectedMediaIndex}
          onConfigurePanGesture={onConfigurePanGesture}
        />
      </GestureHandlerRootView>
    </View>
  );
};

export default MainMediaDisplay;
