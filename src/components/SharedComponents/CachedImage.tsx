import { prefetch } from "@candlefinance/faster-image";
import classnames from "classnames";
import { FasterImageView, Image, View } from "components/styledComponents";
import React, { useCallback, useEffect, useState } from "react";
import type {
  ImageSourcePropType,
  StyleProp,
  ViewStyle,
} from "react-native";
import { NativeModules, Platform, StyleSheet } from "react-native";
import imageFileSize from "sharedHelpers/imageFileSize";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";

// Every remote image in the app loads through this one policy, so they all
// share a single on-disk cache.
//
// iNaturalist media URLs are immutable: the numeric id in the path changes
// whenever the underlying photo does, so a URL never needs revalidating. The
// CDN sends no Cache-Control and no Expires though, which leaves an HTTP cache
// guessing at freshness from Last-Modified — roughly 10% of the file's age, so
// a photo uploaded minutes ago goes stale almost immediately and revalidates
// on nearly every render, and misses outright when offline.
// "discNoCacheControl" skips HTTP semantics entirely and keeps the bytes in
// Nuke's DataCache until iOS reclaims them.
const IMMUTABLE_CACHE_POLICY = "discNoCacheControl";

// The decoded photos kept in memory, which every image shares. Nuke's default
// of ~500 MB filled within minutes of swiping through Identify, while the
// compressed photos stay in the disk cache above, so a decoded one dropped from
// memory is decoded again from disk, not downloaded. Set once, as the module
// loads, before any photo is drawn.
( NativeModules.FasterImageViewManager as {
  setMemoryCacheLimit?: ( megabytes: number ) => void;
} | undefined )?.setMemoryCacheLimit?.( 150 );

let fullSizeHolds = 0;

// The cache above turns away any photo over a tenth of its size, so a photo
// decoded at full size ahead of time (~124 MB for 32 MP) was decoded again
// when it was shown. Call this while such photos are being stepped through,
// and call what it returns when done: until then the cache takes them, with
// room for two, the one on screen and the next.
export const holdFullSizeImages = ( ): ( ( ) => void ) => {
  const setHolds = ( NativeModules.FasterImageViewManager as {
    setHoldsFullSizeImages?: ( holds: boolean ) => void;
  } | undefined )?.setHoldsFullSizeImages;
  fullSizeHolds += 1;
  if ( fullSizeHolds === 1 ) setHolds?.( true );
  let released = false;
  return ( ) => {
    if ( released ) return;
    released = true;
    fullSizeHolds -= 1;
    if ( fullSizeHolds === 0 ) setHolds?.( false );
  };
};

type CachedImageResizeMode = "cover" | "contain" | "center" | "fill";

interface Props {
  accessibilityIgnoresInvertColors?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: "image";
  children?: React.ReactNode;
  className?: string;
  // Decode a local file at full resolution, rather than at the view's size as
  // <Image> does, so it stays sharp when zoomed in.
  fullResolution?: boolean;
  // Decode at most this many pixels on the long side rather than the whole
  // file. Applies wherever the image goes through FasterImageView (remote
  // images, and local files with fullResolution). A grid cell drawing an
  // original-size photo otherwise decodes tens of megabytes to show a few
  // hundred pixels, for every cell on screen.
  maxPixelSize?: number;
  // Keep only this region of the decoded image (FasterImageView on iOS only),
  // drawn into the whole view. maxPixelSize still applies to the whole image,
  // so the region keeps that sharpness without the rest being held.
  cropRect?: NormalizedCrop;
  // placeholderShown: a smaller cached copy of the photo is still drawn, so
  // the failure needn't leave the view blank (e.g. offline)
  onError?: ( details: { placeholderShown: boolean } ) => void;
  onLoad?: ( dimensions: { width: number; height: number } ) => void;
  // React Native's <Image> defaults to "cover" while FasterImageView defaults
  // to "contain". Match <Image> so this drops into existing call sites.
  resizeMode?: CachedImageResizeMode;
  source?: ImageSourcePropType | { uri?: string | null } | null;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  // Seconds to fade a newly loaded image in over. FasterImageView defaults to
  // 0.5 and only skips the fade for memory-cache hits, so every disk-cache hit
  // would fade; <Image> never fades, so default to matching it.
  transitionDuration?: number;
}

const remoteUriFor = ( source: Props["source"] ): string | null => {
  if ( !source || typeof source !== "object" || Array.isArray( source ) ) return null;
  const { uri } = source as { uri?: string | null };
  // Only http(s) goes to the network. file://, ph:// and asset-library:// URIs
  // are already on disk, and FasterImageView can't resolve PHAsset ids at all.
  return typeof uri === "string" && /^https?:\/\//i.test( uri )
    ? uri
    : null;
};

// Downloads images into the disk cache without decoding them, for lists whose
// cells draw at their own size (maxPixelSize): prefetch( ) decodes each one at
// full size into a memory cache the cells' smaller decodes never read. Where
// the native side has no data-only prefetch, falls back to prefetch( ).
// caller is who perf_net counts the downloads, and how many were ever shown, by.
export const prefetchImageData = (
  urls: string[],
  caller: "identifyCurrent" | "identifyNext" | "grid" | "notifications",
) => {
  const prefetchData = NativeModules.FasterImageViewManager?.prefetchData;
  const promise: Promise<unknown> = prefetchData
    ? prefetchData( urls, caller )
    : prefetch( urls );
  return promise.catch( ( ) => null );
};

// Cancels prefetchImageData downloads that are no longer wanted, so ones still
// to come aren't left waiting behind them. A view showing one of these URLs
// keeps loading it. No-op where the native side can't cancel.
export const stopPrefetchingImageData = ( urls: string[] ) => {
  const stop = NativeModules.FasterImageViewManager?.stopPrefetchingData;
  if ( !stop || urls.length === 0 ) return Promise.resolve( null );
  return ( stop( urls ) as Promise<unknown> ).catch( ( ) => null );
};

// Whether CachedImage draws this uri with FasterImageView, i.e. whether
// maxPixelSize applies to it
export const decodesWithFasterImage = ( uri: string, fullResolution = false ) => (
  !!remoteUriFor( { uri } )
  || ( fullResolution && uri.startsWith( "file://" ) && !isAnimatedImageUri( uri ) )
);

// iNaturalist photo sizes, smallest first. They share a URL apart from the
// size segment, e.g. .../photos/123/large.jpg.
const PHOTO_SIZES = ["square", "small", "medium", "large", "original"];
const PHOTO_SIZE_REGEX = /\/(square|small|medium|large|original)\.(jpe?g|png|gif)/i;

// Smaller variants of a large or original iNaturalist photo URL, largest
// first. Thumbnails load fast enough not to need a placeholder.
const smallerVariants = ( uri: string ): string[] => {
  const match = uri.match( PHOTO_SIZE_REGEX );
  const index = match
    ? PHOTO_SIZES.indexOf( match[1].toLowerCase( ) )
    : -1;
  if ( index < PHOTO_SIZES.indexOf( "large" ) ) return [];
  return PHOTO_SIZES.slice( 0, index ).reverse( ).map(
    size => uri.replace( PHOTO_SIZE_REGEX, `/${size}.$2` ),
  );
};

// The largest smaller variant of `remoteUri` that is already cached, to show
// while `remoteUri` itself downloads. Never fetches anything new.
const useCachedPlaceholder = ( remoteUri: string | null ) => {
  const [placeholder, setPlaceholder] = useState<{ for: string; uri: string } | null>( null );
  useEffect( ( ) => {
    const cachedSources = NativeModules.FasterImageViewManager?.cachedSources;
    const variants = remoteUri
      ? smallerVariants( remoteUri )
      : [];
    let cancelled = false;
    if ( remoteUri && cachedSources && variants.length > 0 ) {
      cachedSources( variants ).then( ( cached: string[] ) => {
        const best = variants.find( variant => cached.includes( variant ) );
        if ( !cancelled && best ) setPlaceholder( { for: remoteUri, uri: best } );
      } ).catch( ( ) => null );
    }
    return ( ) => {
      cancelled = true;
    };
  }, [remoteUri] );
  return placeholder?.for === remoteUri
    ? placeholder.uri
    : null;
};

/**
 * The single image component for anything that might load over the network.
 *
 * Sizing, spacing and corner radius go on a wrapping View rather than on the
 * image itself: FasterImageView is a native view that takes its corner radius
 * through the source object instead of through style, so clipping on the
 * wrapper is the one approach that behaves identically for both backends.
 */
const CachedImage = ( {
  accessibilityIgnoresInvertColors = true,
  accessibilityLabel,
  accessibilityRole,
  children,
  className,
  fullResolution = false,
  maxPixelSize,
  cropRect,
  onError,
  onLoad,
  resizeMode = "cover",
  source,
  style,
  testID,
  transitionDuration = 0,
}: Props ) => {
  const remoteUri = remoteUriFor( source );
  const sourceUri = ( source as { uri?: string | null } | null )?.uri;
  const fullResolutionUri = fullResolution && typeof sourceUri === "string"
    && sourceUri.startsWith( "file://" )
    ? sourceUri
    : null;
  // FasterImageView only draws a GIF's first frame, while <Image> plays it. A
  // remote GIF drawn at a bounded size (a grid tile) stays a still, since
  // <Image> would download and decode the whole animation.
  const playsAnimation = isAnimatedImageUri( sourceUri )
    && !cropRect
    && !( remoteUri && maxPixelSize );
  const fasterUri = playsAnimation
    ? null
    : remoteUri ?? fullResolutionUri;
  // A smaller copy of the whole photo can't stand in for a region of it
  const placeholderUri = useCachedPlaceholder( cropRect
    ? null
    : remoteUri );
  const [loadedUri, setLoadedUri] = useState<string | null>( null );

  const handleFasterImageSuccess = useCallback( ( event: {
    nativeEvent: { width: number; height: number };
  } ) => {
    setLoadedUri( remoteUri );
    const { width, height } = event.nativeEvent;
    onLoad?.( { width, height } );
  }, [onLoad, remoteUri] );

  const handleError = useCallback( ( ) => {
    onError?.( { placeholderShown: !!placeholderUri } );
  }, [onError, placeholderUri] );

  const handleImageLoad = useCallback( ( event: {
    nativeEvent: { source: { width: number; height: number } };
  } ) => {
    setLoadedUri( remoteUri );
    if ( !onLoad ) return;
    const { width, height } = event.nativeEvent.source;
    if ( Platform.OS !== "ios" || !playsAnimation || !sourceUri ) {
      onLoad( { width, height } );
      return;
    }
    // On iOS, <Image> reports the size it's drawn at, not the picture's, and a
    // crop framed against the wrong shape cuts the wrong part
    imageFileSize( sourceUri ).catch( ( ) => null ).then( size => onLoad( size
      ? { width: size.w, height: size.h }
      : { width, height } ) );
  }, [onLoad, playsAnimation, remoteUri, sourceUri] );

  return (
    <View
      className={classnames( "overflow-hidden", className )}
      style={style}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      {placeholderUri && loadedUri !== remoteUri && (
        <FasterImageView
          key={placeholderUri}
          style={StyleSheet.absoluteFill}
          accessibilityIgnoresInvertColors={accessibilityIgnoresInvertColors}
          source={{
            url: placeholderUri,
            cachePolicy: IMMUTABLE_CACHE_POLICY,
            resizeMode,
            transitionDuration: 0,
          }}
        />
      )}
      {fasterUri
        ? (
          <FasterImageView
            // Without a key the native view keeps showing the previous image
            // until the new one resolves, which shows the wrong photo in
            // recycled list cells.
            key={fasterUri}
            style={StyleSheet.absoluteFill}
            accessibilityIgnoresInvertColors={accessibilityIgnoresInvertColors}
            source={{
              url: fasterUri,
              // A local file is already on disk.
              cachePolicy: remoteUri
                ? IMMUTABLE_CACHE_POLICY
                : "memory",
              resizeMode,
              transitionDuration,
              // Left out rather than sent as null, which Android can't read
              ...( maxPixelSize
                ? { maxPixelSize }
                : {} ),
              ...( cropRect
                ? { cropRect: [cropRect.x, cropRect.y, cropRect.w, cropRect.h] }
                : {} ),
            }}
            onSuccess={onLoad || placeholderUri
              ? handleFasterImageSuccess
              : undefined}
            onError={onError
              ? handleError
              : undefined}
          />
        )
        : source && (
          <Image
            style={StyleSheet.absoluteFill}
            accessibilityIgnoresInvertColors={accessibilityIgnoresInvertColors}
            source={source as ImageSourcePropType}
            // FasterImageView calls it "fill"; <Image> calls it "stretch".
            resizeMode={resizeMode === "fill"
              ? "stretch"
              : resizeMode}
            onLoad={onLoad || placeholderUri
              ? handleImageLoad
              : undefined}
            onError={onError
              ? handleError
              : undefined}
          />
        )}
      {children}
    </View>
  );
};

export default CachedImage;
