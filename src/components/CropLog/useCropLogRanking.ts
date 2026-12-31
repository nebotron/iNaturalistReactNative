import {
  useCallback, useEffect, useMemo, useRef, useState,
} from "react";
import {
  confirmLabel,
  detectForCropLog,
  getCropLogDetection,
  isCropLogChecked,
  isLabelConfirmed,
  labelSuspicion,
} from "sharedHelpers/cropLogReview";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";

export interface CropLogEntry extends NormalizedCrop {
  // A file's for an import crop, whose uncropped photo isn't on iNaturalist
  url: string;
  savedAt: number;
}

// Mostly downloads; the detection queue limits how many are scored at once
const WORKERS = 6;
const TICK_MS = 1000;
// Ranking reads every entry, so after the first tick it's only done this often
const RANK_EVERY = 5;

const rank = ( entries: CropLogEntry[] ): string[] => entries
  .flatMap( entry => {
    const detection = getCropLogDetection( entry.url );
    return detection && !isLabelConfirmed( entry.url, entry )
      ? [{ url: entry.url, suspicion: labelSuspicion( entry, detection ) }]
      : [];
  } )
  .sort( ( a, b ) => b.suspicion - a.suspicion )
  .map( ( { url } ) => url );

// Orders the log by how unlikely each label is, checking photos not checked
// yet for as long as it's enabled.
const useCropLogRanking = ( entries: CropLogEntry[], enabled: boolean ) => {
  // Ranked from the start when it opens enabled, as nothing else ranks the log
  // if every photo is already checked
  const [order, setOrder] = useState<string[]>( ( ) => ( enabled
    ? rank( entries )
    : [] ) );
  const [checking, setChecking] = useState( true );
  const latestEntries = useRef( entries );
  useEffect( ( ) => { latestEntries.current = entries; }, [entries] );

  const refresh = useCallback( ( ) => setOrder( rank( latestEntries.current ) ), [] );

  useEffect( ( ) => {
    if ( !enabled ) return ( ) => undefined;
    let stopped = false;
    const pending = entries.filter( ( { url } ) => !isCropLogChecked( url ) );
    let done = entries.length - pending.length;
    setChecking( pending.length > 0 );

    const work = async ( ) => {
      while ( !stopped ) {
        const entry = pending.shift( );
        if ( !entry ) return;
        // eslint-disable-next-line no-await-in-loop
        await detectForCropLog( entry.url, { inAdvance: true } ).catch( ( ) => null );
        done += 1;
        if ( !stopped && done === entries.length ) {
          setChecking( false );
          refresh( );
        }
      }
    };
    for ( let i = 0; i < WORKERS; i += 1 ) void work( );
    let ticks = 0;
    let rankedAt = done;
    const timer = setInterval( ( ) => {
      if ( done === entries.length ) {
        clearInterval( timer );
      } else if ( ticks % RANK_EVERY === 0 && done > rankedAt ) {
        rankedAt = done;
        refresh( );
      }
      ticks += 1;
    }, TICK_MS );
    return ( ) => {
      stopped = true;
      clearInterval( timer );
    };
  }, [enabled, entries, refresh] );

  // Marks a label as right, which takes it out of the ranking
  const confirm = useCallback( ( url: string, label: NormalizedCrop ) => {
    confirmLabel( url, label );
    setOrder( urls => urls.filter( u => u !== url ) );
  }, [] );

  const ranked = useMemo( ( ) => {
    const byUrl = new Map( entries.map( entry => [entry.url, entry] ) );
    return order.flatMap( url => byUrl.get( url ) ?? [] );
  }, [entries, order] );

  return {
    checking, confirm, ranked, refresh,
  };
};

export default useCropLogRanking;
