import {
  prefetchImageData,
  stopPrefetchingImageData,
} from "components/SharedComponents/CachedImage";
import {
  useCallback, useEffect, useMemo, useRef, useState,
} from "react";
import type { ViewToken } from "react-native";
import { canCopyCachedOriginal, cropDownloadUrl } from "sharedHelpers/ensureLocalImageForCrop";

import type { CropLogEntry } from "./useCropLogRanking";

// From the first entry on screen, which shows about two
const ENTRIES_AHEAD = 4;
// Long enough that scrolling past entries doesn't download their originals
const SETTLE_MS = 1000;

// Downloads the originals of the entries on screen and next into the image
// cache, where the crop editor looks first. The rows only cache the large size,
// so tapping one waited 2 to 4 s for its original.
const useCropOriginalsPreload = ( entries: CropLogEntry[], enabled: boolean ) => {
  const [firstVisible, setFirstVisible] = useState( 0 );
  const requested = useRef<string[]>( [] );

  const onViewableItemsChanged = useCallback(
    ( { viewableItems }: { viewableItems: ViewToken[] } ) => {
      const index = viewableItems[0]?.index;
      if ( typeof index === "number" ) setFirstVisible( index );
    },
    [],
  );

  // A string, so entries reloaded without a change don't start it over
  const wanted = useMemo( ( ) => ( enabled && canCopyCachedOriginal( )
    ? entries
      .slice( firstVisible, firstVisible + ENTRIES_AHEAD )
      // An import crop's photo is already a file
      .filter( ( { url } ) => /^https?:/.test( url ) )
      .map( ( { url } ) => cropDownloadUrl( url, "original" ) )
      .join( "\n" )
    : "" ), [enabled, entries, firstVisible] );

  useEffect( ( ) => {
    const urls = wanted.split( "\n" ).filter( Boolean );
    void stopPrefetchingImageData( requested.current.filter( url => !urls.includes( url ) ) );
    requested.current = requested.current.filter( url => urls.includes( url ) );
    const timer = setTimeout( ( ) => {
      const added = urls.filter( url => !requested.current.includes( url ) );
      requested.current = urls;
      if ( added.length > 0 ) void prefetchImageData( added );
    }, SETTLE_MS );
    return ( ) => clearTimeout( timer );
  }, [wanted] );

  useEffect( ( ) => ( ) => { void stopPrefetchingImageData( requested.current ); }, [] );

  return onViewableItemsChanged;
};

export default useCropOriginalsPreload;
