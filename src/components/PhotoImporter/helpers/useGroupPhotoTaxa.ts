import { RealmContext } from "providers/contexts";
import { useEffect, useMemo, useState } from "react";
import type Realm from "realm";
import { firstDevicePhotoLocation } from "sharedHelpers/devicePhotoLocation";
import type { UseSuggestionsOfflineSuggestion } from "sharedHooks/useSuggestions/types";
import { predictOffline } from "sharedHooks/useSuggestions/useOfflineSuggestions";
import type { GroupedPhoto } from "stores/createObservationFlowSlice";

import groupedPhotoKey from "./groupedPhotoKey";

const { useRealm } = RealmContext;

type Photo = NonNullable<GroupedPhoto["photos"]>[number];
type PredictedTaxon = UseSuggestionsOfflineSuggestion["taxon"];

interface KeyedTaxon {
  key: string;
  taxon: PredictedTaxon;
}

// The on-device model's best guess for each photo, by the uri it was made
// from, so leaving the screen and coming back doesn't run the model again. Null
// for a photo the model couldn't read. A crop gives a photo a new uri, and so
// a new prediction, since the model sees a different picture.
const predictedTaxa = new Map<string, PredictedTaxon | null>( );
const running = new Map<string, Promise<void>>( );

const predictTaxon = ( photo: Photo, realm: Realm ): Promise<void> => {
  const { uri } = photo.image;
  const alreadyRunning = running.get( uri );
  if ( alreadyRunning ) return alreadyRunning;
  const { latitude, longitude } = firstDevicePhotoLocation( [photo] ) || {};
  const prediction = predictOffline( {
    latitude, longitude, photoUri: uri, realm,
  } )
    .then( suggestions => {
      const [best] = [...( suggestions?.results || [] )]
        .sort( ( a, b ) => b.combined_score - a.combined_score );
      predictedTaxa.set( uri, best?.taxon ?? null );
    } )
    // predictOffline has logged it
    .catch( ( ) => { predictedTaxa.set( uri, null ); } )
    .finally( ( ) => { running.delete( uri ); } );
  running.set( uri, prediction );
  return prediction;
};

const NO_TAXA: KeyedTaxon[] = [];

// The predicted taxon of every grouped photo, keyed by groupedPhotoKey. Photos
// are predicted one at a time, and the result only changes once all of them are
// done (and none is still being copied), so a grid sorted by it moves once
// rather than under the user's finger with every photo.
const useGroupPhotoTaxa = (
  groupedPhotos: GroupedPhoto[],
  enabled: boolean,
  // Leaves the model alone while something else is on screen, e.g. the cropper
  paused: boolean,
): { isPredicting: boolean; taxa: KeyedTaxon[] } => {
  const realm = useRealm( );
  const [predicted, setPredicted] = useState<{
    groupedPhotos: GroupedPhoto[] | null;
    taxa: KeyedTaxon[];
  }>( { groupedPhotos: null, taxa: NO_TAXA } );

  useEffect( ( ) => {
    if ( !enabled || paused ) return ( ) => undefined;
    let cancelled = false;
    const predictAll = async ( ) => {
      const photos = groupedPhotos.flatMap( group => group.photos || [] );
      const copied = photos.filter( photo => !photo.pending );
      for ( const photo of copied ) {
        if ( !predictedTaxa.has( photo.image.uri ) ) {
          // eslint-disable-next-line no-await-in-loop
          await predictTaxon( photo, realm );
        }
        if ( cancelled ) return;
      }
      if ( copied.length < photos.length ) return;
      setPredicted( {
        groupedPhotos,
        taxa: copied.flatMap( photo => {
          const taxon = predictedTaxa.get( photo.image.uri );
          return taxon
            ? [{ key: groupedPhotoKey( photo ), taxon }]
            : [];
        } ),
      } );
    };
    predictAll( );
    return ( ) => { cancelled = true; };
  }, [enabled, groupedPhotos, paused, realm] );

  return useMemo( ( ) => ( {
    isPredicting: enabled && predicted.groupedPhotos !== groupedPhotos,
    taxa: predicted.taxa,
  } ), [enabled, groupedPhotos, predicted] );
};

export default useGroupPhotoTaxa;
