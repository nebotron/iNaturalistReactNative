import { useEffect, useState } from "react";
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";
import type { PreloadResult } from "sharedHelpers/imageCropPreload";
import { enqueuePreload, preloadCache, releaseCropSource } from "sharedHelpers/imageCropPreload";

import type { CropLogEntry } from "./useCropLogRanking";

type Prepared = Record<string, PreloadResult | null>;

// Not the hook's own, as a photo dropped while loading may be wanted again by
// the time it finishes, if the screen was closed and opened
const wanted = new Set<string>( );

const drop = ( url: string ) => {
  wanted.delete( url );
  // One still loading is released when it finishes
  const finished = preloadCache.get( url );
  if ( finished ) releaseCropSource( url, [finished.localUri, finished.displayUri] );
};

const prepare = async ( {
  url, x, y, w, h,
}: CropLogEntry ): Promise<PreloadResult | null> => {
  // One kept from elsewhere may be of a differently cropped version
  preloadCache.delete( url );
  // Photos are prepared one at a time, so the downloads, which are what's slow,
  // go on ahead together
  const download = ensureLocalImageForCrop( url, "original" );
  // Handled once its turn comes
  download.catch( ( ) => undefined );
  const result = await enqueuePreload( url, url, {
    x, y, w, h,
  }, { exportSource: ( ) => download } ).catch( ( ) => null );
  if ( result && !wanted.has( url ) ) {
    releaseCropSource( url, [result.localUri, result.displayUri] );
  }
  return result;
};

// Prepares these entries' photos for the cropper, in order, and deletes each
// one's files once its entry is no longer among them. By url: null for a photo
// that couldn't be read, nothing for one still loading.
const usePreparedPhotos = ( entries: CropLogEntry[] ): Prepared => {
  const [prepared, setPrepared] = useState<Prepared>( {} );

  useEffect( ( ) => {
    const urls = new Set( entries.map( ( { url } ) => url ) );
    [...wanted].filter( url => !urls.has( url ) ).forEach( drop );
    entries.filter( ( { url } ) => !wanted.has( url ) ).forEach( entry => {
      wanted.add( entry.url );
      void prepare( entry ).then( result => setPrepared( prev => ( {
        ...Object.fromEntries( Object.entries( prev ).filter( ( [url] ) => wanted.has( url ) ) ),
        [entry.url]: result,
      } ) ) );
    } );
  }, [entries] );

  useEffect( ( ) => ( ) => [...wanted].forEach( drop ), [] );

  return prepared;
};

export default usePreparedPhotos;
