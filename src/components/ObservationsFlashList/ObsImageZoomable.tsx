import type {
  DetailRegion,
  SharedZoomableImageRef,
} from "components/MediaViewer/SharedZoomableImage";
import SharedZoomableImage from "components/MediaViewer/SharedZoomableImage";
import React, {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { PixelRatio, StyleSheet } from "react-native";
import { saveAnimalCrop } from "sharedHelpers/animalCropLog";
import { clampToCropPanLimits } from "sharedHelpers/cropPanTranslateLimits";
import type { ImageZoomTransform } from "sharedHelpers/imageZoomTransformToCrop";
import { imageZoomTransformToNormalizedCrop } from "sharedHelpers/imageZoomTransformToCrop";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { computeContainRect, isSameCrop } from "sharedHelpers/normalizedCropTypes";
import photoUriForPixelSize from "sharedHelpers/photoUriForPixelSize";

const MAX_SCALE = 100;
// A framed photo is drawn sharper than the tile once it's this much larger
const DETAIL_OVER_TILE = 1.25;
// Past this a capped decode saves little over the whole file
const DETAIL_FULL_PX = 4096;
// How much of the photo around the framed window the sharper copy keeps, so
// clamping at an edge or a small pan still lands on sharp pixels
const REGION_MARGIN = 1.2;

const styles = StyleSheet.create( {
  hidden: { opacity: 0 },
} );

// Dimensions of photos already drawn, by uri. A grid cell remounts whenever
// the list recycles it onto a photo (every scroll), and a framed photo can't
// be framed until its dimensions are known: without these it waited for the
// image to load each time, drawing the whole photo, zoomed out, in between.
const MAX_KNOWN_DIMS = 2000;
const knownDims = new Map<string, { width: number; height: number }>( );
const rememberDims = ( uri: string, dims: { width: number; height: number } ) => {
  knownDims.delete( uri );
  knownDims.set( uri, dims );
  if ( knownDims.size > MAX_KNOWN_DIMS ) {
    const oldest = knownDims.keys( ).next( ).value;
    if ( oldest !== undefined ) knownDims.delete( oldest );
  }
};

interface Props {
  uri: string;
  // Decode the local file at full resolution rather than at the tile's size
  fullResolution?: boolean;
  // Play a remote GIF, which means decoding it whole (see CachedImage)
  playGif?: boolean;
  // Where a pinch is logged as this photo's framing. Left out, the caller
  // handles the new framing itself through onCropChange.
  logUri?: string;
  // Known dimensions, e.g. from subject detection. Without them the tile
  // learns the dimensions from the image once it loads.
  imageWidth?: number;
  imageHeight?: number;
  // The framing to start from. Without one the whole photo is shown, fitted
  // to the square.
  initialCrop?: NormalizedCrop | null;
  // The caller owns the framing (Group Photos): a different crop arriving
  // later, such as a re-crop saved in the crop editor, reframes the photo even
  // after it has been pinched.
  followCrop?: boolean;
  size: number;
  // Exposure multiplier drawn over the photo (1 = unchanged)
  brightness?: number;
  onCropChange?: (
    crop: NormalizedCrop,
    dims: { width: number; height: number },
  ) => void;
  // Called when a double-tap zooms the photo
  onDoubleTap?: ( ) => void;
  // Called once the photo has been drawn
  onLoad?: ( ) => void;
  testID?: string;
}

// Builds a transform that frames a normalized crop centered in the square tile.
// Uses fitCropScale so the whole subject fits; this may letterbox when the
// subject spans a large portion of a non-square image.
const frameCropTransform = (
  crop: NormalizedCrop,
  size: number,
  imageWidth: number,
  imageHeight: number,
): ImageZoomTransform => {
  const contain = computeContainRect( size, size, imageWidth, imageHeight );
  if ( contain.width <= 0 || contain.height <= 0 ) {
    return {
      scale: 1, translateX: 0, translateY: 0, focalX: 0, focalY: 0,
    };
  }
  const fitCropScale = Math.min(
    size / ( crop.w * contain.width ),
    size / ( crop.h * contain.height ),
  );
  const scale = Math.min( MAX_SCALE, fitCropScale );
  const center = size / 2;
  const cropCenterX = contain.left + ( crop.x + crop.w / 2 ) * contain.width;
  const cropCenterY = contain.top + ( crop.y + crop.h / 2 ) * contain.height;
  return {
    scale,
    translateX: 0,
    translateY: 0,
    focalX: ( center - cropCenterX ) * scale,
    focalY: ( center - cropCenterY ) * scale,
  };
};

// The part of the photo a framed tile shows (with a margin), and where it sits
// in the tile before the zoom transform: what frameCropTransform's window
// covers, shifted inside the photo the way the pan limits keep it.
export const framedRegion = (
  crop: NormalizedCrop,
  size: number,
  imageWidth: number,
  imageHeight: number,
): DetailRegion | null => {
  const contain = computeContainRect( size, size, imageWidth, imageHeight );
  if ( contain.width <= 0 || contain.height <= 0 ) return null;
  const { scale } = frameCropTransform( crop, size, imageWidth, imageHeight );
  const w = Math.min( 1, ( size / scale / contain.width ) * REGION_MARGIN );
  const h = Math.min( 1, ( size / scale / contain.height ) * REGION_MARGIN );
  const clamp = ( v: number, hi: number ) => Math.min( Math.max( v, 0 ), hi );
  const x = clamp( crop.x + crop.w / 2 - w / 2, 1 - w );
  const y = clamp( crop.y + crop.h / 2 - h / 2, 1 - h );
  return {
    crop: {
      x, y, w, h,
    },
    frame: {
      left: contain.left + x * contain.width,
      top: contain.top + y * contain.height,
      width: w * contain.width,
      height: h * contain.height,
    },
  };
};

// Renders a grid photo with a two-finger pinch/pan that reuses the shared
// image-zoom engine (via SharedZoomableImage) so the gesture behaves
// identically to the crop editor, MediaViewer and IDing game. Single-finger
// panning is disabled so one finger scrolls the list; two fingers are
// required to pan or zoom.
const ObsImageZoomable = ( {
  uri,
  fullResolution,
  playGif = false,
  logUri,
  imageWidth: knownImageWidth,
  imageHeight: knownImageHeight,
  initialCrop,
  followCrop = false,
  size,
  brightness,
  onCropChange,
  onDoubleTap,
  onLoad,
  testID = "ObsList.photo",
}: Props ) => {
  const zoomRef = useRef<SharedZoomableImageRef | null>( null );
  const [loadedDims, setLoadedDims] = useState<{ width: number; height: number } | null>(
    ( ) => knownDims.get( uri ) ?? null,
  );
  const imageWidth = knownImageWidth || loadedDims?.width || 0;
  const imageHeight = knownImageHeight || loadedDims?.height || 0;

  const handleImageDimensionsChange = useCallback(
    ( dims: { width: number; height: number } ) => {
      rememberDims( uri, dims );
      setLoadedDims( prev => (
        prev?.width === dims.width && prev?.height === dims.height
          ? prev
          : dims
      ) );
    },
    [uri],
  );

  const cropPanContext = {
    imageWidth,
    imageHeight,
    viewportWidth: size,
    viewportHeight: size,
    cropSize: size,
  };

  // Once the user has framed the photo by hand, nothing arriving later (a
  // logged crop resolving, the image dimensions loading) may reframe it.
  const interactedRef = useRef( false );
  // The crop last applied and the ones pinches have reported since. A crop
  // prop matching one of these is the tile's own framing coming back (a quick
  // second pinch can report before the first one's crop is saved), not a new
  // one to apply.
  const knownCropsRef = useRef<NormalizedCrop[]>( [] );

  // On gesture end, report the framed region. Logged by logUri (the canonical
  // photo URL) rather than uri (which may be a tone-mapped or thumbnail file)
  // so the entry is findable on lookup.
  const handleInteractionEnd = useCallback( ( ) => {
    if ( !zoomRef.current ) return;
    if ( imageWidth <= 0 || imageHeight <= 0 ) return;
    interactedRef.current = true;
    const crop = imageZoomTransformToNormalizedCrop(
      imageWidth,
      imageHeight,
      size,
      size,
      size,
      zoomRef.current.readTransform( ),
    );
    knownCropsRef.current = [...knownCropsRef.current.slice( -4 ), crop];
    if ( logUri ) saveAnimalCrop( logUri, crop );
    onCropChange?.( crop, { width: imageWidth, height: imageHeight } );
  }, [logUri, imageWidth, imageHeight, onCropChange, size] );

  // Frame the starting crop once the image dimensions are known.
  // applyTransform only sets shared values, so it is safe to call regardless
  // of layout timing (same path as the crop editor). A crop is applied a
  // single time per photo; the engine keeps the live transform thereafter. A
  // photo with no crop yet starts whole (the engine's resting state), and
  // still takes a crop that turns up later (a framing logged elsewhere
  // resolving) until the user pinches. With followCrop, any crop different
  // from the one shown is applied.
  const appliedRef = useRef( false );
  // A photo that starts framed stays hidden until it can be framed (its
  // dimensions are known), so it never shows whole first. One whose crop turns
  // up later is already showing, whole, and reframes when it does.
  const [startsFramed] = useState( !!initialCrop );
  const framed = !startsFramed || ( imageWidth > 0 && imageHeight > 0 );
  // Before paint, so a photo whose dimensions are already known is drawn
  // framed from its first frame.
  useLayoutEffect( ( ) => {
    if ( !initialCrop ) return;
    if ( followCrop ) {
      if ( knownCropsRef.current.some( crop => isSameCrop( crop, initialCrop ) ) ) return;
    } else if ( appliedRef.current || interactedRef.current ) {
      return;
    }
    const zoom = zoomRef.current;
    if ( !zoom ) return;
    if ( size <= 0 || imageWidth <= 0 || imageHeight <= 0 ) return;
    const framed = frameCropTransform( initialCrop, size, imageWidth, imageHeight );
    // Clamp the framing so a subject near an edge doesn't shift the image past
    // that edge (matches the crop clamping applied during gestures).
    zoom.applyTransform( clampToCropPanLimits( cropPanContext, framed ) );
    appliedRef.current = true;
    knownCropsRef.current = [initialCrop];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri, size, imageWidth, imageHeight, initialCrop, followCrop] );

  // Decode the photo at the tile's size: a grid of originals otherwise holds a
  // full-resolution bitmap per visible cell, hundreds of megabytes for photos
  // shown a few hundred pixels across. A photo framed tighter than the whole
  // image, or pinched, gets a sharper copy on top. Scale is at most one over
  // the crop's shorter side (the photo's long side fills the tile at scale 1),
  // so that bounds the pixels the framing needs without knowing the
  // photo's dimensions.
  const [pinched, setPinched] = useState( false );
  const handleInteractionStart = useCallback( ( ) => setPinched( true ), [] );
  const tilePx = Math.ceil( size * PixelRatio.get( ) );
  const framedPx = initialCrop
    ? tilePx / Math.max( 0.01, Math.min( initialCrop.w, initialCrop.h ) )
    : tilePx;
  // Until it's pinched, a framed tile shows one window of the photo, so its
  // sharper copy keeps just that region: decoded at the framing's sharpness,
  // but holding a tile's worth of pixels rather than the whole photo (up to
  // 130MB a tile for 32MP photos framed on small subjects, 920MB held on
  // Group Photos, Dec 2). Pinching can pan anywhere, so then it's the whole.
  const region = !pinched && initialCrop && imageWidth > 0 && imageHeight > 0
    ? framedRegion( initialCrop, size, imageWidth, imageHeight )
    : null;
  let detail: boolean | number = false;
  if ( pinched || ( framedPx >= DETAIL_FULL_PX && !region ) ) {
    detail = true;
  } else if ( framedPx > tilePx * DETAIL_OVER_TILE ) {
    // Bucketed so a reframing doesn't re-decode for a few pixels' difference
    detail = Math.ceil( framedPx / 256 ) * 256;
  }
  // Download only the size the framing needs too: an original is up to 2048px
  // and often over a megabyte. The original loads once the user pinches, as
  // the sharper copy only: swapping the photo's own source would blank it
  // until the original arrived, a flash as the pinch starts.
  // The photo underneath keeps the source it mounted with: a pinch saves a
  // new framing, which changes framedPx, and a new source remounts the native
  // view blank until it loads, a flash wherever the sharper copy hasn't
  // covered it yet. The sharper copy on top follows the framing instead.
  // A new uri (Group Photos moving the photo to the copy of its original
  // that its first crop keeps) is the same photo: once pinched, the sharper
  // copy follows it and covers the photo underneath, keeping its last copy up
  // until the new one loads, so the photo underneath stays as it is.
  const [base, setBase] = useState( ( ) => ( {
    uri,
    loadUri: photoUriForPixelSize( uri, framedPx ),
  } ) );
  if ( base.uri !== uri && !pinched ) {
    setBase( { uri, loadUri: photoUriForPixelSize( uri, framedPx ) } );
  }
  const { loadUri } = base;

  return (
    <SharedZoomableImage
      ref={zoomRef}
      uri={loadUri}
      fullResolution={fullResolution}
      maxPixelSize={playGif
        ? undefined
        : tilePx}
      detail={detail}
      detailUri={pinched
        ? uri
        : undefined}
      detailRegion={( detail && region ) || undefined}
      onInteractionStart={handleInteractionStart}
      brightness={brightness}
      style={[{ width: size, height: size }, !framed && styles.hidden]}
      // scale 1 renders the whole image contained (letterboxed) in the square, so
      // allowing pinch down to 1 lets the user shrink the photo until it fully fits.
      minScale={1}
      maxScale={MAX_SCALE}
      isPinchEnabled
      isSingleFingerPanEnabled={false}
      isSingleTapEnabled={false}
      cropPanContext={cropPanContext}
      onInteractionEnd={handleInteractionEnd}
      onDoubleTap={onDoubleTap}
      onImageDimensionsChange={handleImageDimensionsChange}
      onLoad={onLoad}
      testID={testID}
    />
  );
};

export default ObsImageZoomable;
