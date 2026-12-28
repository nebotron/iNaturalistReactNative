import classNames from "classnames";
import { IconicTaxonIcon } from "components/SharedComponents";
import CachedImage from "components/SharedComponents/CachedImage";
import { View } from "components/styledComponents";
import React, {
  useCallback, useEffect, useState,
} from "react";
import type { LayoutChangeEvent } from "react-native";
import { PixelRatio, StyleSheet } from "react-native";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import photoUriForPixelSize from "sharedHelpers/photoUriForPixelSize";
import useSubjectDetectionForUri from "sharedHelpers/useSubjectDetectionForUri";
import colors from "styles/tailwindColors";

import ObsImageZoomable from "./ObsImageZoomable";

interface Props {
  autoDetectSubject?: boolean;
  // With autoDetectSubject, a detection less confident than this shows the
  // whole photo instead of framing the subject. A crop the user framed by
  // hand is always honored.
  minSubjectConfidence?: number;
  // Shrink a non-square photo to fit the square instead of cropping it
  fitImage?: boolean;
  iconicTaxonIconSize?: number;
  iconicTaxonName?: string;
  imageClassName?: string;
  initialContainerSize?: number;
  isBackground?: boolean;
  onLoad?: ( uri: string ) => void;
  onError?: ( ) => void;
  opaque?: boolean;
  uri?: {
    uri?: string | null;
  };
  white?: boolean;
  // Lets a two-finger pinch zoom and pan the photo even without subject
  // detection; the photo starts whole (or at a framing the user logged
  // earlier) and a pinch is logged as its framing.
  zoomable?: boolean;
  // Hands the framing to the caller instead: the photo starts at zoomCrop
  // and a pinch reports its new framing through onZoomCropChange rather than
  // logging it (Group Photos, which crops the file itself).
  zoomCrop?: NormalizedCrop | null;
  // Identifies the photo when uri can move to another file of the same photo
  // (Group Photos' first crop copies the original to keep it). The zoomable
  // image stays mounted across that move, keeping what it has drawn up until
  // the new file loads, rather than remounting blank. Defaults to the uri.
  zoomKey?: string;
  onZoomCropChange?: ( crop: NormalizedCrop ) => void;
  // Called when a double-tap zooms the photo
  onDoubleTap?: ( ) => void;
  // Exposure multiplier drawn over a zoomable photo (1 = unchanged)
  brightness?: number;
}

const CLASS_NAMES = [
  "grow",
  "aspect-square",
] as const;

// Plain styles with cssInterop={false}, since every grid tile draws these
// (see tileStyles in ObsImagePreview). Each matches the classes it replaced
// (tests/unit/components/ObservationsFlashList/plainTileStyles.test.js).
export const obsImageStyles = StyleSheet.create( {
  // grow aspect-square relative overflow-hidden
  container: {
    flexGrow: 1, aspectRatio: 1, position: "relative", overflow: "hidden",
  },
  // absolute w-full h-full
  fill: { position: "absolute", width: "100%", height: "100%" },
  // absolute w-full h-full bg-white opacity-50
  opaque: {
    position: "absolute",
    width: "100%",
    height: "100%",
    backgroundColor: colors.white,
    opacity: 0.5,
  },
} );

const ObsImage = ( {
  autoDetectSubject = false,
  fitImage = false,
  iconicTaxonName,
  imageClassName,
  initialContainerSize,
  isBackground = false,
  onLoad,
  onError,
  opaque = false,
  uri,
  white = false,
  iconicTaxonIconSize,
  minSubjectConfidence,
  zoomable = false,
  zoomCrop,
  zoomKey,
  onZoomCropChange,
  onDoubleTap,
  brightness,
}: Props ) => {
  const [containerSize, setContainerSize] = useState<number | null>(
    initialContainerSize ?? null,
  );

  const cropControlled = !!onZoomCropChange;
  const zoomEnabled = autoDetectSubject || zoomable || cropControlled;

  const handleLayout = useCallback( ( event: LayoutChangeEvent ) => {
    setContainerSize( event.nativeEvent.layout.width );
  }, [] );

  const detection = useSubjectDetectionForUri(
    zoomEnabled && !cropControlled && uri?.uri
      ? uri.uri
      : undefined,
    // Without autoDetectSubject the detector never runs; only a crop the user
    // pinched to is honored, not one from the crop editor.
    { loggedCropOnly: !autoDetectSubject, forGrid: true },
  );

  const displayUri = uri?.uri;

  const lowConfidence = autoDetectSubject
    && minSubjectConfidence !== undefined
    && detection?.confidence !== undefined
    && detection.confidence < minSubjectConfidence;
  // No initial crop: the zoomable image starts with the whole photo fitted
  const detectedCrop = lowConfidence
    ? null
    : detection?.crop;

  // The uri whose zoomable image has finished loading
  const [zoomLoadedUri, setZoomLoadedUri] = useState<string | null>( null );
  const handleZoomLoad = useCallback( ( ) => {
    setZoomLoadedUri( displayUri ?? null );
    if ( displayUri ) onLoad?.( displayUri );
  }, [displayUri, onLoad] );
  // The uri last drawn as a plain image, before the tile was measured or
  // subject detection resolved
  const [plainShownUri, setPlainShownUri] = useState<string | null>( null );

  // Once the tile is measured (and, with autoDetectSubject, subject detection
  // resolves) render the photo through the shared image-zoom engine so a
  // two-finger gesture zooms and pans it exactly like the crop editor,
  // MediaViewer and IDing game. A zoomable photo without detection starts out
  // whole and picks up a hand-framed crop when it resolves.
  //
  // The zoom engine (gesture handlers, Reanimated worklets) is the costliest
  // part of a grid tile to mount, so a tile draws the plain photo first and
  // mounts it once JS is idle. Mounting it with every tile left the JS thread
  // busy for 63% of the time on My Observations, too busy to render cells as
  // they scrolled in, so whole screens of tiles showed blank. Tiles a fling
  // passes over never mount it.
  const [zoomIdle, setZoomIdle] = useState( cropControlled );
  useEffect( ( ) => {
    if ( zoomIdle || !zoomEnabled ) return ( ) => undefined;
    const id = requestIdleCallback( ( ) => setZoomIdle( true ) );
    return ( ) => cancelIdleCallback( id );
  }, [zoomIdle, zoomEnabled] );
  const showZoomable = Boolean(
    ( autoDetectSubject
      ? detection
      : zoomable || cropControlled )
    && zoomIdle
    && containerSize
    && uri?.uri,
  );

  // Keep the plain image under the zoomable one until the zoomable one has
  // loaded, so swapping between them doesn't flash the placeholder icon.
  if ( displayUri && !showZoomable && plainShownUri !== displayUri ) {
    setPlainShownUri( displayUri );
  }
  // The plain image draws the whole photo, so a photo the caller frames is
  // left to the zoomable image, which shows only once it's framed: drawing
  // the plain one first flashed every framed Group Photos cell zoomed out as
  // the list recycled it on scroll.
  const framedByCaller = cropControlled && !!zoomCrop;
  const showPlain = !!displayUri && !framedByCaller && (
    !showZoomable
    || ( plainShownUri === displayUri && zoomLoadedUri !== displayUri )
  );
  // The user's own GIF keeps playing once it's uploaded and drawn from its
  // remote copy, which CachedImage draws as a still when given a maxPixelSize.
  // Other people's (the tiles that detect a subject) stay stills, since playing
  // one downloads and decodes the whole animation.
  const playGif = !autoDetectSubject && isAnimatedImageUri( displayUri );
  // A tile of known size only needs the photo at the size it's drawn at:
  // download the smallest iNaturalist variant that covers it and decode no
  // more pixels than it shows (see ObsImageZoomable)
  const tilePx = containerSize && !cropControlled && !playGif
    ? Math.ceil( containerSize * PixelRatio.get( ) )
    : null;
  const plainUri = displayUri && tilePx
    ? photoUriForPixelSize( displayUri, tilePx )
    : displayUri;

  return (
    <View
      cssInterop={false}
      style={obsImageStyles.container}
      onLayout={zoomEnabled
        ? handleLayout
        : undefined}
    >
      <View cssInterop={false} style={obsImageStyles.fill}>
        <IconicTaxonIcon
          imageClassName={[
            ...CLASS_NAMES,
            imageClassName,
            {
              "bg-darkGray": white && isBackground,
              "bg-transparent": white && !isBackground,
            },
            "border-0",
          ]}
          iconicTaxonName={iconicTaxonName}
          white={white}
          isBackground={isBackground}
          size={iconicTaxonIconSize}
        />
      </View>
      { showPlain && (
        <CachedImage
          key={uri.uri}
          className={classNames( CLASS_NAMES, showZoomable && "absolute" )}
          testID={showZoomable
            ? undefined
            : "ObsList.photo"}
          source={{ uri: plainUri }}
          // The long side fills the tile when contained; covering a square
          // stretches it past the tile, so leave room for oblong photos
          maxPixelSize={tilePx
            ? tilePx * ( fitImage
              ? 1
              : 2 )
            : undefined}
          onError={onError}
          onLoad={onLoad && ( ( ) => onLoad( displayUri ) )}
          resizeMode={fitImage
            ? "contain"
            : "cover"}
        />
      ) }
      { showZoomable && displayUri && containerSize && (
        <ObsImageZoomable
          key={zoomKey ?? uri?.uri}
          uri={displayUri}
          // Group Photos frames the file itself, so it's drawn at full resolution
          fullResolution={cropControlled}
          playGif={playGif}
          logUri={cropControlled
            ? undefined
            : displayUri}
          imageWidth={detection?.imageWidth}
          imageHeight={detection?.imageHeight}
          initialCrop={cropControlled
            ? zoomCrop
            : detectedCrop}
          followCrop={cropControlled}
          onCropChange={onZoomCropChange}
          onDoubleTap={onDoubleTap}
          size={containerSize}
          brightness={brightness}
          onLoad={handleZoomLoad}
        />
      ) }
      { opaque && (
        <View cssInterop={false} style={obsImageStyles.opaque} />
      ) }
    </View>
  );
};

export default ObsImage;
