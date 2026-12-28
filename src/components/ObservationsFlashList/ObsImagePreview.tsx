import type { ArgumentArray } from "classnames";
import classNames from "classnames";
import { INatIcon, PhotoCount } from "components/SharedComponents";
import SoundPlayButton from "components/SharedComponents/SoundPlayButton";
import { View } from "components/styledComponents";
import type { PropsWithChildren } from "react";
import React, {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { LayoutChangeEvent, ViewStyle } from "react-native";
import { FlatList, StyleSheet } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import LinearGradient from "react-native-linear-gradient";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { getShadow } from "styles/global";
import colors from "styles/tailwindColors";

import ObsImage from "./ObsImage";

const ICON_DROP_SHADOW = getShadow( {
  offsetHeight: 1,
  shadowOpacity: 1,
  shadowRadius: 1,
} );

// Plain styles with cssInterop={false} for what every grid tile draws:
// NativeWind wraps every View in hooks of its own, className or not, and its
// style code was behind 37% of the samples that named what set off a garbage
// collection (25 profiles, builds 1129-1130). Each matches the classes it
// replaced (tests/unit/components/ObservationsFlashList/plainTileStyles.test.js).
export const tileStyles = StyleSheet.create( {
  // overflow-hidden relative w-full h-full
  squareContainer: {
    overflow: "hidden", position: "relative", width: "100%", height: "100%",
  },
  // flex items-center justify-center rounded-full absolute top-2.5 right-2.5
  // w-[24px] h-[24px]
  selectable: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9999,
    position: "absolute",
    top: 10,
    right: 10,
    width: 24,
    height: 24,
  },
  // bg-white
  selectableSelected: { backgroundColor: colors.white },
  // border-2 border-white
  selectableUnselected: { borderWidth: 2, borderColor: colors.white },
  // absolute right-0 p-2
  photoCount: { position: "absolute", right: 0, padding: 8 },
  // absolute right-1
  photoCountSmall: { position: "absolute", right: 4 },
  top0: { top: 0 },
  bottom0: { bottom: 0 },
  top1: { top: 4 },
  bottom1: { bottom: 4 },
  // absolute w-full h-full
  fill: { position: "absolute", width: "100%", height: "100%" },
  // absolute left-0
  soundButton: { position: "absolute", left: 0 },
  // absolute left-1 bottom-1
  soundIconSmall: { position: "absolute", left: 4, bottom: 4 },
  // absolute left-0 top-0 p-2
  soundIcon: {
    position: "absolute", left: 0, top: 0, padding: 8,
  },
  // h-full
  fullHeight: { height: "100%" },
} );

interface Props extends PropsWithChildren {
  autoDetectSubject?: boolean;
  // Detector confidence below which the whole photo is shown (see ObsImage)
  minSubjectConfidence?: number;
  fitImage?: boolean;
  className?: string;
  hasSound?: boolean;
  height?: string;
  hidePhotoCount?: boolean;
  iconicTaxonName?: string;
  isBackground?: boolean;
  isMultiplePhotosTop?: boolean;
  isSmall?: boolean;
  obsPhotosCount?: number;
  // Called when the image can't be decoded, so a caller that has another file
  // to try (a device-photo cell whose generated thumbnail won't open) can.
  onError?: ( ) => void;
  opaque?: boolean;
  photos?: ( { uri?: string | null } | null )[];
  selectable?: boolean;
  selected?: boolean;
  // Shows a play button for this sound in place of the sound icon
  soundUri?: string;
  source?: {
    uri: string | null;
  };
  style?: ViewStyle;
  testID?: string;
  useShortGradient?: boolean;
  white?: boolean;
  width?: string;
  // Lets a two-finger pinch zoom and pan the photo (see ObsImage)
  zoomable?: boolean;
  // Caller-controlled framing for a single photo (see ObsImage)
  zoomCrop?: NormalizedCrop | null;
  // Identifies that photo across moves of its file (see ObsImage)
  zoomKey?: string;
  onZoomCropChange?: ( crop: NormalizedCrop ) => void;
  // Called when a double-tap zooms that photo (see ObsImage)
  onDoubleTap?: ( ) => void;
  // Exposure multiplier drawn over a zoomable photo (1 = unchanged)
  brightness?: number;
  hideGradientOverlay?: boolean;
  squareCorners?: boolean;
}

const getBorderRadiusClass = (
  squareCorners: boolean,
  isSmall: boolean,
): string | null => {
  if ( squareCorners ) {
    return null;
  }
  return isSmall
    ? "rounded-lg"
    : "rounded-2xl";
};

const ObsImagePreview = ( {
  autoDetectSubject = false,
  children,
  className,
  fitImage = false,
  hasSound = false,
  height = "h-[62px]",
  hidePhotoCount,
  iconicTaxonName,
  isBackground = true,
  isMultiplePhotosTop = false,
  isSmall = false,
  minSubjectConfidence,
  obsPhotosCount = 0,
  onError,
  opaque = false,
  photos,
  selectable = false,
  selected = false,
  soundUri,
  source,
  style,
  testID,
  useShortGradient,
  white = false,
  width = "w-[62px]",
  zoomable = false,
  zoomCrop,
  zoomKey,
  onZoomCropChange,
  onDoubleTap,
  brightness,
  hideGradientOverlay = false,
  squareCorners = false,
}: Props ) => {
  // Start from the width the caller sized the tile to, when it gave one, so
  // the photo is drawn at its final size on the first render instead of only
  // after layout (which swapped the image out and made the grid flicker).
  const [containerWidth, setContainerWidth] = useState<number | null>(
    typeof style?.width === "number"
      ? Math.round( style.width )
      : null,
  );
  const currentIndexRef = useRef( 0 );
  const flatListRef = useRef<FlatList<{ uri?: string | null } | null>>( null );
  const borderRadius = getBorderRadiusClass( squareCorners, isSmall );

  useLayoutEffect( ( ) => {
    currentIndexRef.current = 0;
    flatListRef.current?.scrollToOffset?.( { offset: 0, animated: false } );
  }, [photos] );

  const goToPrev = useCallback( ( ) => {
    const next = Math.max( 0, currentIndexRef.current - 1 );
    currentIndexRef.current = next;
    flatListRef.current?.scrollToIndex?.( { index: next, animated: true } );
  }, [] );

  const goToNext = useCallback( ( ) => {
    if ( !photos ) return;
    const next = Math.min( photos.length - 1, currentIndexRef.current + 1 );
    currentIndexRef.current = next;
    flatListRef.current?.scrollToIndex?.( { index: next, animated: true } );
  }, [photos] );

  const swipeGesture = useMemo(
    ( ) => Gesture.Pan( )
      .runOnJS( true )
      .maxPointers( 1 )
      .activeOffsetX( [-10, 10] )
      .failOffsetY( [-10, 10] )
      .onUpdate( ( { translationX } ) => {
        if ( !containerWidth || !photos ) return;
        const baseOffset = currentIndexRef.current * containerWidth;
        const targetOffset = baseOffset - translationX;
        const maxOffset = ( photos.length - 1 ) * containerWidth;
        flatListRef.current?.scrollToOffset( {
          offset: Math.max( 0, Math.min( maxOffset, targetOffset ) ),
          animated: false,
        } );
      } )
      .onEnd( ( { translationX, velocityX } ) => {
        const isSwipeLeft = translationX < -30 || ( translationX < 0 && velocityX < -200 );
        const isSwipeRight = translationX > 30 || ( translationX > 0 && velocityX > 200 );
        if ( isSwipeLeft ) {
          goToNext( );
        } else if ( isSwipeRight ) {
          goToPrev( );
        } else {
          flatListRef.current?.scrollToIndex( {
            index: currentIndexRef.current,
            animated: true,
          } );
        }
      } ),
    [containerWidth, goToNext, goToPrev, photos],
  );

  const carouselWidthStyle = useMemo(
    ( ) => ( containerWidth
      ? { width: containerWidth }
      : undefined ),
    [containerWidth],
  );

  const handleContainerLayout = useCallback( ( e: LayoutChangeEvent ) => {
    const width = Math.round( e.nativeEvent.layout.width );
    setContainerWidth( prev => ( prev === width
      ? prev
      : width ) );
  }, [] );

  const imageClassNames: ArgumentArray = [
    "overflow-hidden",
    "relative",
  ];

  if ( squareCorners ) {
    imageClassNames.push( "w-full", "h-full" );
  } else {
    imageClassNames.push( "max-h-[210px]", height, width );
  }

  if ( className ) {
    imageClassNames.push( className );
  }

  if ( borderRadius ) {
    imageClassNames.push( borderRadius );
  }

  const renderPhotoCount = useCallback( ( ) => {
    if ( obsPhotosCount <= 1 || hidePhotoCount ) return null;

    if ( isSmall ) {
      return (
        <View
          cssInterop={false}
          style={[
            tileStyles.photoCountSmall,
            isMultiplePhotosTop
              ? tileStyles.top1
              : tileStyles.bottom1,
            ICON_DROP_SHADOW,
          ]}
        >
          <INatIcon name="photos-outline" color={colors.white} size={16} />
        </View>
      );
    }

    return (
      <View
        cssInterop={false}
        pointerEvents="none"
        style={[
          tileStyles.photoCount,
          isMultiplePhotosTop
            ? tileStyles.top0
            : tileStyles.bottom0,
          ICON_DROP_SHADOW,
        ]}
      >
        { obsPhotosCount !== 0
          && <PhotoCount count={obsPhotosCount} /> }
      </View>
    );
  }, [
    hidePhotoCount,
    isMultiplePhotosTop,
    isSmall,
    obsPhotosCount,
  ] );

  const renderSelectable = useCallback( ( ) => {
    if ( selectable ) {
      return (
        <View
          cssInterop={false}
          style={[
            tileStyles.selectable,
            selected
              ? tileStyles.selectableSelected
              : tileStyles.selectableUnselected,
            ICON_DROP_SHADOW,
          ]}
        >
          {selected && (
            <INatIcon name="checkmark" color={colors.darkGray} size={12} />
          )}
        </View>
      );
    }
    return null;
  }, [selectable, selected] );

  const renderGradient = useCallback( ( ) => {
    if ( hideGradientOverlay ) return null;
    if ( isSmall ) return null;
    if ( useShortGradient ) {
      return (
        <LinearGradient
          pointerEvents="none"
          colors={["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0.6) 100%)"]}
          style={tileStyles.fill}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 0, y: 1 }}
        />
      );
    }
    return (
      <LinearGradient
        pointerEvents="none"
        colors={["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0.5) 100%)"]}
        style={tileStyles.fill}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 0.75 }}
      />
    );
  }, [isSmall, useShortGradient, hideGradientOverlay] );

  const renderSoundIcon = useCallback( ( ) => {
    if ( soundUri ) {
      return (
        <View
          cssInterop={false}
          style={[
            tileStyles.soundButton,
            isSmall
              ? tileStyles.bottom0
              : tileStyles.top0,
          ]}
        >
          <SoundPlayButton
            uri={soundUri}
            color={colors.white}
            size={isSmall
              ? 16
              : 20}
            dropShadow
          />
        </View>
      );
    }
    if ( !hasSound ) return null;

    if ( isSmall ) {
      return (
        <View
          cssInterop={false}
          style={[tileStyles.soundIconSmall, ICON_DROP_SHADOW]}
        >
          <INatIcon name="sound" color={colors.white} size={16} />
        </View>
      );
    }

    return (
      <View
        cssInterop={false}
        pointerEvents="none"
        style={[tileStyles.soundIcon, ICON_DROP_SHADOW]}
      >
        <INatIcon name="sound" color={colors.white} size={18} />
      </View>
    );
  }, [hasSound, isSmall, soundUri] );

  // A small preview with no observation photos shows a taxon photo. Keep the
  // placeholder's border until the photo has loaded: without it, a white icon
  // over the AI camera's feed is hard to see while the photo downloads. The
  // border is drawn over the preview because changing the container's border
  // when the photo loads makes the preview vanish on Android
  const isTaxonPreview = isSmall && obsPhotosCount === 0;
  const [loadedUri, setLoadedUri] = useState<string>( );
  const showPlaceholderBorder = isTaxonPreview
    && ( !source?.uri || loadedUri !== source.uri );
  const roundedClassName = className?.split( " " ).find( name => name.startsWith( "rounded" ) )
    ?? borderRadius;

  let content;

  if ( isTaxonPreview ) {
    imageClassNames.push( "justify-center", "items-center" );
  }

  const useCarousel = photos && photos.length > 1;

  const carouselGetItemLayout = useCallback(
    ( _: unknown, index: number ) => ( {
      length: containerWidth ?? 0,
      offset: ( containerWidth ?? 0 ) * index,
      index,
    } ),
    [containerWidth],
  );

  const renderCarouselItem = useCallback(
    ( info: { item: { uri?: string | null } | null } ) => (
      <View cssInterop={false} style={[tileStyles.fullHeight, carouselWidthStyle]}>
        <ObsImage
          autoDetectSubject={autoDetectSubject}
          minSubjectConfidence={minSubjectConfidence}
          fitImage={fitImage}
          initialContainerSize={containerWidth ?? undefined}
          uri={info.item ?? undefined}
          zoomable={zoomable}
          opaque={opaque}
          iconicTaxonName={iconicTaxonName}
          white={white}
          isBackground={isBackground}
          iconicTaxonIconSize={isSmall
            ? 22
            : 100}
        />
      </View>
    ),
    [
      autoDetectSubject,
      carouselWidthStyle,
      containerWidth,
      fitImage,
      iconicTaxonName,
      isBackground,
      isSmall,
      minSubjectConfidence,
      opaque,
      white,
      zoomable,
    ],
  );

  if ( isSmall && obsPhotosCount === 0 && !source?.uri && soundUri ) {
    content = <SoundPlayButton uri={soundUri} color={colors.darkGray} size={24} />;
  } else if ( isSmall && obsPhotosCount === 0 && hasSound ) {
    content = <INatIcon name="sound" color={colors.darkGray} size={24} />;
  } else if ( useCarousel ) {
    content = (
      <>
        {carouselWidthStyle && (
          <FlatList
            ref={flatListRef}
            data={photos}
            renderItem={renderCarouselItem}
            keyExtractor={( _, index ) => String( index )}
            horizontal
            pagingEnabled
            scrollEnabled={false}
            showsHorizontalScrollIndicator={false}
            style={carouselWidthStyle}
            className="h-full"
            getItemLayout={carouselGetItemLayout}
            // Only the photo on screen and its neighbors: FlatList otherwise
            // mounts the first ten at once, loading every photo of the
            // observation for each tile in the grid.
            initialNumToRender={1}
            maxToRenderPerBatch={1}
            windowSize={3}
            extraData={containerWidth}
          />
        )}
        {renderGradient( )}
        {renderSelectable( )}
        {renderPhotoCount( )}
        {renderSoundIcon( )}
        {children}
      </>
    );
  } else {
    content = (
      <>
        <ObsImage
          autoDetectSubject={autoDetectSubject}
          minSubjectConfidence={minSubjectConfidence}
          fitImage={fitImage}
          initialContainerSize={containerWidth ?? undefined}
          uri={source}
          zoomable={zoomable}
          zoomCrop={zoomCrop}
          zoomKey={zoomKey}
          onZoomCropChange={onZoomCropChange}
          onDoubleTap={onDoubleTap}
          brightness={brightness}
          onError={onError}
          onLoad={isTaxonPreview
            ? setLoadedUri
            : undefined}
          opaque={opaque}
          iconicTaxonName={iconicTaxonName}
          white={white}
          isBackground={isBackground}
          iconicTaxonIconSize={isSmall
            ? 22
            : 100}
        />
        {renderGradient( )}
        {renderSelectable( )}
        {renderPhotoCount( )}
        {renderSoundIcon( )}
        {children}
      </>
    );
  }

  // The square tiles of the photo grids take no classes from the caller
  const isPlainSquare = squareCorners && !className && imageClassNames.length === 4;
  const containerView = (
    <View
      cssInterop={isPlainSquare
        ? false
        : undefined}
      className={isPlainSquare
        ? undefined
        : classNames( imageClassNames )}
      style={isPlainSquare
        ? [tileStyles.squareContainer, style]
        : style}
      testID={testID}
      onLayout={handleContainerLayout}
    >
      {content}
      {showPlaceholderBorder && (
        <View
          className={classNames(
            "absolute w-full h-full border-2",
            roundedClassName,
            { "border-white": white },
          )}
          testID="ObsImagePreview.placeholderBorder"
        />
      )}
    </View>
  );

  if ( useCarousel ) {
    return (
      <GestureDetector gesture={swipeGesture}>
        {containerView}
      </GestureDetector>
    );
  }

  return containerView;
};

export default ObsImagePreview;
