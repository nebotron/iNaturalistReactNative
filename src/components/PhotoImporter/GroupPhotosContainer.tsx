import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import type { FlashListRef } from "@shopify/flash-list";
import { useQueryClient } from "@tanstack/react-query";
import { duplicateGroupedMediaGroups } from
  "components/PhotoImporter/helpers/duplicateGroupedMedia";
import groupedPhotoKey from "components/PhotoImporter/helpers/groupedPhotoKey";
import { frameUncroppedGroupPhotos } from "components/PhotoImporter/helpers/groupPhotoCrops";
import restoreGroupedPhotos from "components/PhotoImporter/helpers/groupPhotosUndo";
import {
  createObservationFromGroupedMedia,
} from "components/PhotoImporter/helpers/photoLibraryMediaHelpers";
import {
  preparePickerAfterImport,
} from "components/PhotoImporter/helpers/preloadNewestPickerPhotos";
import { isVideoDerivedPhoto } from "components/PhotoImporter/helpers/videoImportHelpers";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { NativeScrollEvent, NativeSyntheticEvent, ViewToken } from "react-native";
import { Alert } from "react-native";
import type { RealmObservation, RealmObservationPojo } from "realmModels/types";
import {
  beginLocationWriteBatch,
  endLocationWriteBatch,
  saveObservationsAndApplyTrackedLocation,
} from "sharedHelpers/applyTrackedLocationToPhotos";
import {
  resolveDevicePhotoUriFromGroupedPhoto,
} from "sharedHelpers/deleteDevicePhotosDuringObservationPrep";
import {
  forgetUploadedDevicePhotoUris,
  recordUploadedDevicePhotoUris,
} from "sharedHelpers/duplicateUploadedDevicePhotos";
import { holdImportedOriginals } from "sharedHelpers/importedOriginals";
import { log } from "sharedHelpers/logger";
import mapWithConcurrency from "sharedHelpers/mapWithConcurrency";
import { awaitPendingGroupPhotoCrops } from "sharedHelpers/pendingGroupPhotoCrops";
import type { PrefetchTimings } from "sharedHelpers/prefetchObservationSuggestions";
import {
  prefetchSuggestionsForObservations,
} from "sharedHelpers/prefetchObservationSuggestions";
import {
  requestQueuedDeletionAlbumSync,
  unqueueRemovedGroupPhotoUris,
} from "sharedHelpers/queuedDeletionAlbum";
import {
  addRemovedGroupPhotoUris,
  restoreRemovedGroupPhotoUris,
} from "sharedHelpers/removedGroupPhotoUris";
import { moveSharedGroupedPhotos } from "sharedHelpers/shareExtensionFiles";
import { sortByTaxonomyWithKey } from "sharedHelpers/taxonomicSort";
import { useExitObservationFlow, useGridLayout, useTranslation } from "sharedHooks";
import useStableCallback from "sharedHooks/useStableCallback";
import useTaxonomicLineages from "sharedHooks/useTaxonomicLineages";
import type { GroupedPhoto } from "stores/createObservationFlowSlice";
import useStore from "stores/useStore";

import GroupPhotos from "./GroupPhotos";
import flattenAndOrderSelectedPhotos, {
  sortGroupsByTime,
} from "./helpers/groupPhotoHelpers";
import type { VideoGifPhoto } from "./helpers/saveVideoGif";
import useGroupPhotoTaxa from "./helpers/useGroupPhotoTaxa";
import VideoGifEditor from "./VideoGifEditor";

const { useRealm } = RealmContext;

const logger = log.extend( "GroupPhotosContainer" );

// The device library photos a grouped media item came from, i.e. the photos
// this import is about to turn into an observation.
function devicePhotoUrisFromGroup( group: GroupedPhoto ): string[] {
  return ( group.photos || [] )
    .map( photo => resolveDevicePhotoUriFromGroupedPhoto( photo ) )
    .filter( ( uri ): uri is string => !!uri );
}

// A group sorts by the photo its cell opens on
const groupTaxonKey = ( group: GroupedPhoto ): string => ( group.photos?.[0]
  ? groupedPhotoKey( group.photos[0] )
  : "" );

function findScrollTargetIndex(
  newPhotos: GroupedPhoto[],
  uri: string | null,
  fallbackIndex: number | null,
): number | null {
  if ( uri == null ) return null;
  const index = newPhotos.findIndex( obs => obs.photos?.some( p => p.image.uri === uri ) );
  if ( index >= 0 ) return index;
  if ( fallbackIndex != null && newPhotos.length > 0 ) {
    return Math.min( fallbackIndex, newPhotos.length - 1 );
  }
  return null;
}

const GroupPhotosContainer = ( ) => {
  const queryClient = useQueryClient( );
  const { t } = useTranslation( );
  const { gridItemStyle } = useGridLayout( undefined, "fullWidth" );
  const itemHeight = gridItemStyle.height;
  const realm = useRealm( );
  const navigation = useNavigation( );
  const exitObservationFlow = useExitObservationFlow( );
  const setGroupedPhotos = useStore( state => state.setGroupedPhotos );
  const groupedPhotos = useStore( state => state.groupedPhotos );
  const firstObservationDefaults = useStore( state => state.firstObservationDefaults ) || {};
  const addPendingGroupPhotoDeletionUris = useStore(
    state => state.addPendingGroupPhotoDeletionUris,
  );
  const removePendingGroupPhotoDeletionUris = useStore(
    state => state.removePendingGroupPhotoDeletionUris,
  );
  const pushGroupPhotosUndo = useStore( state => state.pushGroupPhotosUndo );
  const popGroupPhotosUndo = useStore( state => state.popGroupPhotosUndo );
  const canUndo = useStore( state => state.groupPhotosUndoStack.length > 0 );
  const resetMyObsOffsetToRestore = useStore( state => state.resetMyObsOffsetToRestore );

  // Taxonomic order is only how the grid is shown. The store stays newest
  // first, so switching back, undoing, and importing all keep that order.
  const byTaxon = useStore( state => state.layout.groupPhotosByTaxon );
  const setGroupPhotosByTaxon = useStore( state => state.layout.setGroupPhotosByTaxon );
  const isFocused = useIsFocused( );
  const { isPredicting, taxa } = useGroupPhotoTaxa( groupedPhotos, byTaxon, !isFocused );
  const lineages = useTaxonomicLineages( taxa, byTaxon );
  const inDisplayOrder = useCallback(
    ( groups: GroupedPhoto[] ) => ( byTaxon
      ? sortByTaxonomyWithKey( groups, lineages, groupTaxonKey )
      : groups ),
    [byTaxon, lineages],
  );
  const displayedGroups = useMemo(
    ( ) => inDisplayOrder( groupedPhotos ),
    [groupedPhotos, inDisplayOrder],
  );
  const toggleByTaxon = useCallback(
    ( ) => setGroupPhotosByTaxon( !byTaxon ),
    [byTaxon, setGroupPhotosByTaxon],
  );

  // Cells still standing in for photos being copied out of the device library
  // (see PhotoLibrary): the grid opens on them and fills each one in as its
  // photo lands.
  const pendingCount = useMemo(
    ( ) => groupedPhotos.reduce(
      ( count, group ) => count + ( group.photos || [] ).filter( photo => photo.pending ).length,
      0,
    ),
    [groupedPhotos],
  );

  const [selectedIndices, setSelectedIndices] = useState<number[]>( [] );
  const [isDuplicatingPhotos, setIsDuplicatingPhotos] = useState( false );
  const [isCreatingObservations, setIsCreatingObservations] = useState( false );
  const [gifToEdit, setGifToEdit] = useState<VideoGifPhoto | null>( null );
  const closeGifEditor = useCallback( ( ) => setGifToEdit( null ), [] );

  const selectedObservations = useMemo(
    ( ) => selectedIndices
      .map( index => groupedPhotos[index] )
      .filter( Boolean ),
    [groupedPhotos, selectedIndices],
  );

  useEffect( ( ) => {
    setSelectedIndices( prev => prev.filter(
      index => index >= 0 && index < groupedPhotos.length,
    ) );
  }, [groupedPhotos.length] );

  const flashListRef = useRef<FlashListRef<GroupedPhoto>>( null );
  const firstVisibleItemUri = useRef<string | null>( null );
  const firstVisibleItemIndex = useRef<number | null>( null );
  const pendingScrollOffset = useRef<number | null>( null );
  const scrollOffset = useRef( 0 );

  const onScroll = useCallback( ( event: NativeSyntheticEvent<NativeScrollEvent> ) => {
    scrollOffset.current = event.nativeEvent.contentOffset.y;
  }, [] );

  const onViewableItemsChanged = useCallback( (
    { viewableItems }: { viewableItems: ViewToken<GroupedPhoto>[] },
  ) => {
    const firstVisible = viewableItems.find( vi => vi.item?.photos );
    if ( firstVisible ) {
      firstVisibleItemUri.current = firstVisible.item.photos?.[0]?.image?.uri ?? null;
      firstVisibleItemIndex.current = firstVisible.index ?? null;
    }
  }, [] );

  useEffect( ( ) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if ( pendingScrollOffset.current !== null ) {
      const offset = pendingScrollOffset.current;
      pendingScrollOffset.current = null;
      timer = setTimeout( ( ) => {
        flashListRef.current?.scrollToOffset( { offset, animated: false } );
      }, 0 );
    }
    return ( ) => clearTimeout( timer );
  }, [groupedPhotos] );

  const selectAllPhotos = useStableCallback( () => {
    // Cells still standing in for photos being copied can't be combined or
    // cropped yet, so they're left out of a select-all the same way a tap on
    // one is ignored.
    setSelectedIndices(
      groupedPhotos
        .map( ( _obs, index ) => index )
        .filter( index => !( groupedPhotos[index].photos || [] ).some( photo => photo.pending ) ),
    );
  } );

  // Flips the current selection, not the rendered one: a double-tap toggles
  // twice, possibly before the first has rendered
  const toggleSelected = useStableCallback( ( observation: GroupedPhoto ) => {
    const index = groupedPhotos.indexOf( observation );
    if ( index < 0 ) {
      return;
    }
    setSelectedIndices( prev => ( prev.includes( index )
      ? prev.filter( selectedIndex => selectedIndex !== index )
      : [...prev, index] ) );
  } );

  const setPendingScrollOffset = useCallback( ( targetIndex: number | null ) => {
    if ( targetIndex === null ) return;
    const oldIndex = firstVisibleItemIndex.current ?? targetIndex;
    const delta = targetIndex - oldIndex;
    pendingScrollOffset.current = Math.max( 0, scrollOffset.current + delta * itemHeight );
  }, [itemHeight] );

  // Read from the store rather than the render closure: a photo that finished
  // copying (or a background crop) between the last render and this tap would
  // otherwise be rewritten back to the placeholder it replaced, and nothing
  // would ever fill it in again.
  const currentGroupedPhotos = ( ) => useStore.getState( ).groupedPhotos;

  const combinePhotos = () => {
    if ( selectedObservations.length < 2 ) {
      return;
    }

    const orderedPhotos = flattenAndOrderSelectedPhotos( selectedObservations );
    if ( orderedPhotos.length === 0 ) {
      return;
    }
    const mostRecentPhoto = orderedPhotos[0];
    // Collect soundUris from all selected items (sound-only or mixed groups)
    const selectedSoundUris = selectedObservations
      .map( obs => obs.soundUri )
      .filter( ( uri ): uri is string => !!uri );
    const newObsList: GroupedPhoto[] = [];

    currentGroupedPhotos( ).forEach( obs => {
      // Sound-only items: merge into combined group if selected, else keep
      if ( obs.soundUri !== undefined && !obs.photos?.length ) {
        if ( !selectedObservations.includes( obs ) ) {
          newObsList.push( obs );
        }
        return;
      }
      const containsSelected = mostRecentPhoto && obs.photos?.includes( mostRecentPhoto );

      if ( containsSelected ) {
        const combinedGroup = selectedSoundUris.length > 0
          ? { photos: orderedPhotos, soundUri: selectedSoundUris[0] }
          : { photos: orderedPhotos };
        newObsList.push( combinedGroup );
      } else {
        const filteredPhotos = obs.photos?.filter(
          item => !orderedPhotos.includes( item ),
        );
        if ( filteredPhotos && filteredPhotos.length > 0 ) {
          const group = obs.soundUri
            ? { photos: filteredPhotos, soundUri: obs.soundUri }
            : { photos: filteredPhotos };
          newObsList.push( group );
        }
      }
    } );

    // Extra selected sounds (beyond the first) remain as separate items
    for ( let i = 1; i < selectedSoundUris.length; i += 1 ) {
      newObsList.push( { soundUri: selectedSoundUris[i] } );
    }

    pushGroupPhotosUndo( { groups: currentGroupedPhotos( ) } );
    setPendingScrollOffset( findScrollTargetIndex(
      inDisplayOrder( newObsList ),
      firstVisibleItemUri.current,
      firstVisibleItemIndex.current,
    ) );
    setGroupedPhotos( newObsList );
    setSelectedIndices( [] );
  };

  const separateObservations = ( observations: GroupedPhoto[] ) => {
    let maxCombinedItems = 0;

    observations.forEach( obs => {
      // Count photos + sound as separate items for the threshold check
      const numItems = ( obs.photos?.length || 0 ) + ( obs.soundUri
        ? 1
        : 0 );
      if ( numItems > maxCombinedItems ) {
        maxCombinedItems = numItems;
      }
    } );

    if ( maxCombinedItems < 2 ) {
      return;
    }

    const separatedItems: GroupedPhoto[] = [];
    const orderedPhotos = flattenAndOrderSelectedPhotos( observations );

    currentGroupedPhotos( ).forEach( obs => {
      const filteredGroupedPhotos = obs.photos?.filter(
        item => orderedPhotos.includes( item ),
      ) || [];

      if ( filteredGroupedPhotos.length > 0 ) {
        filteredGroupedPhotos.forEach( photo => {
          separatedItems.push( { photos: [photo] } );
        } );
        // If the group had a sound, keep it as a separate item
        if ( obs.soundUri ) {
          separatedItems.push( { soundUri: obs.soundUri, timestamp: obs.timestamp } );
        }
      } else {
        separatedItems.push( obs );
      }
    } );

    const sortedSeparatedItems = sortGroupsByTime( separatedItems );
    pushGroupPhotosUndo( { groups: currentGroupedPhotos( ) } );
    setPendingScrollOffset( findScrollTargetIndex(
      inDisplayOrder( sortedSeparatedItems ),
      firstVisibleItemUri.current,
      firstVisibleItemIndex.current,
    ) );
    setGroupedPhotos( sortedSeparatedItems );
    setSelectedIndices( [] );
  };

  const duplicateObservations = async ( observations: GroupedPhoto[] ) => {
    if ( observations.length === 0 ) {
      return;
    }

    setIsDuplicatingPhotos( true );
    try {
      const duplicatedGroups = await duplicateGroupedMediaGroups( observations );
      const groups = currentGroupedPhotos( );
      const indexToDuplicate: Record<number, GroupedPhoto> = {};
      observations.forEach( ( obs, i ) => {
        const originalIndex = groups.indexOf( obs );
        if ( originalIndex >= 0 ) {
          indexToDuplicate[originalIndex] = duplicatedGroups[i];
        }
      } );
      const newGroupedPhotos: GroupedPhoto[] = [];
      groups.forEach( ( group, index ) => {
        newGroupedPhotos.push( group );
        if ( indexToDuplicate[index] !== undefined ) {
          newGroupedPhotos.push( indexToDuplicate[index] );
        }
      } );
      pushGroupPhotosUndo( { groups } );
      setGroupedPhotos( newGroupedPhotos );
      setSelectedIndices( [] );
    } finally {
      setIsDuplicatingPhotos( false );
    }
  };

  // Removed photos are queued for the imported album as they're removed, but
  // written to the Photos library only once the user leaves this screen, so
  // the library write doesn't land while they're still sorting photos.
  const removedAnyPhotos = useRef( false );
  useEffect( ( ) => ( ) => {
    if ( removedAnyPhotos.current ) requestQueuedDeletionAlbumSync( );
  }, [] );

  // Removes one photo from its group, or everything in the given observations
  // when no photo is given
  const removeObservations = (
    observations: GroupedPhoto[],
    onlyPhoto?: NonNullable<GroupedPhoto["photos"]>[number],
  ) => {
    const orderedPhotos = onlyPhoto
      ? [onlyPhoto]
      : flattenAndOrderSelectedPhotos( observations );
    const removedPhotos = new Set( orderedPhotos );

    // Record the removed photos' device URIs instead of deleting them. An
    // import no longer deletes anything from the library: every deletion is a
    // PHPhotoLibrary confirmation iOS can silently wedge, and doing that on
    // each import was both intrusive and unreliable. The URIs are saved
    // (see removedGroupPhotoUris.ts) so these stay hidden from the photo
    // picker and can be deleted in one pass from the imported album.
    // A GIF made from a video is the exception: removing it keeps the video.
    const deviceUrisToDelete = orderedPhotos
      .filter( photo => !isVideoDerivedPhoto( photo ) )
      .map( photo => resolveDevicePhotoUriFromGroupedPhoto( photo ) )
      .filter( ( uri ): uri is string => !!uri );
    // Only what this removal newly recorded is taken back out if it's undone
    let removedDeviceUris: string[] = [];
    let pendingDeletionUris: string[] = [];
    if ( deviceUrisToDelete.length > 0 ) {
      const alreadyPending = new Set( useStore.getState( ).pendingGroupPhotoDeletionUris );
      pendingDeletionUris = [...new Set( deviceUrisToDelete )]
        .filter( uri => !alreadyPending.has( uri ) );
      addPendingGroupPhotoDeletionUris( deviceUrisToDelete );
      removedDeviceUris = addRemovedGroupPhotoUris( deviceUrisToDelete );
      removedAnyPhotos.current = true;
    }

    // No line here: this fires on every photo the user removes (317 times in
    // five days, usually "staged 1"), and what was staged is reported again by
    // the deletion itself, which is where a problem would actually show up.

    // Groups the removal doesn't touch are kept as the same objects, so their
    // cells don't all re-render as if they held new photos.
    const removedFromGroup: GroupedPhoto[] = [];
    const groupsBefore = currentGroupedPhotos( );
    groupsBefore.forEach( obs => {
      if ( obs.soundUri !== undefined ) {
        if ( !observations.includes( obs ) ) {
          removedFromGroup.push( obs );
        }
        return;
      }
      const photos = obs.photos || [];
      const filteredGroupedPhotos = photos.filter( item => !removedPhotos.has( item ) );
      if ( filteredGroupedPhotos.length > 0 ) {
        removedFromGroup.push( filteredGroupedPhotos.length === photos.length
          ? obs
          : { photos: filteredGroupedPhotos } );
      }
    } );

    pushGroupPhotosUndo( {
      groups: groupsBefore,
      removedKeys: [
        ...orderedPhotos.map( photo => groupedPhotoKey( photo ) ),
        ...observations
          .map( obs => obs.soundUri )
          .filter( ( uri ): uri is string => !!uri ),
      ],
      removedDeviceUris,
      pendingDeletionUris,
    } );
    setPendingScrollOffset( findScrollTargetIndex(
      inDisplayOrder( removedFromGroup ),
      firstVisibleItemUri.current,
      firstVisibleItemIndex.current,
    ) );
    // remove from group photos screen
    setGroupedPhotos( removedFromGroup );
    setSelectedIndices( [] );

    // With every photo removed there's nothing left to group, so go straight
    // back to the picker to choose some more. Popping back to the picker this
    // import was started from keeps its params (and so what Cancel does
    // there); an import that never had one underneath (resumed on a cold
    // start, or handed over by the share extension) gets a fresh one in place
    // of this screen.
    if ( removedFromGroup.length === 0 ) {
      const pickerRoute = navigation.getState( )?.routes
        .find( route => route.name === "PhotoLibrary" );
      navigation.dispatch( pickerRoute
        ? StackActions.popTo( "PhotoLibrary", {
          ...( pickerRoute.params || {} ),
          fromGroupPhotos: false,
        } )
        : StackActions.replace( "PhotoLibrary" ) );
    }
  };

  // The separate, duplicate, and remove buttons live on each photo, so they
  // always act on the photo they're drawn on rather than on the selection.
  // Stable, so the grid's cells don't all re-render each time this does
  const separateItem = useStableCallback(
    ( item: GroupedPhoto ) => separateObservations( [item] ),
  );
  const duplicateItem = useStableCallback(
    ( item: GroupedPhoto ) => duplicateObservations( [item] ),
  );
  const removeItem = useStableCallback(
    (
      item: GroupedPhoto,
      photo?: NonNullable<GroupedPhoto["photos"]>[number],
    ) => removeObservations( [item], photo ),
  );
  const clearSelection = useCallback( ( ) => setSelectedIndices( [] ), [] );

  // Puts the grid back the way it was before the last remove, combine,
  // separate, or duplicate. A removal undone also takes its photos back off
  // the removed list, so they aren't hidden from the picker or filed in the
  // imported album.
  const undo = useStableCallback( ( ) => {
    const entry = popGroupPhotosUndo( );
    if ( !entry ) return;
    const restored = restoreGroupedPhotos(
      entry.groups,
      currentGroupedPhotos( ),
      entry.removedKeys,
    );
    if ( entry.removedDeviceUris?.length ) {
      restoreRemovedGroupPhotoUris( entry.removedDeviceUris );
      unqueueRemovedGroupPhotoUris( entry.removedDeviceUris );
    }
    if ( entry.pendingDeletionUris?.length ) {
      removePendingGroupPhotoDeletionUris( entry.pendingDeletionUris );
    }
    setPendingScrollOffset( findScrollTargetIndex(
      inDisplayOrder( restored ),
      firstVisibleItemUri.current,
      firstVisibleItemIndex.current,
    ) );
    setGroupedPhotos( restored );
    setSelectedIndices( [] );
  } );

  // Backing out of Group Photos abandons the import entirely: nothing here has
  // been saved yet, and the grouped photos are persisted (see
  // useResumeGroupPhotos), so leaving any of this behind would drop the user
  // back into a stale import on the next cold start.
  const discardImport = useCallback( ( ) => {
    // Photos the user removed from the grid stay recorded as "gone" even
    // though the import is being abandoned. Removing a photo is a decision
    // about the photo, not about the import: the user said it shouldn't be
    // kept, so it stays hidden from the picker and still turns up in Photo
    // Cleanup rather than quietly coming back.
    //
    // The photos still in the batch are left alone. Nothing was saved, so
    // indexing them as saved would hide photos from the picker that the user
    // still has, and "discard" is the user backing out of this import, not a
    // decision about the photos themselves.

    // Resets the observation flow slice: groupedPhotos, photoLibraryUris,
    // pendingGroupPhotoDeletionUris, and the rest of the import state. The
    // staged device photos are deliberately not deleted.
    exitObservationFlow( );
  }, [exitObservationFlow] );

  const navBasedOnUserSettings = async ( ) => {
    // The import button is disabled while photos are still being copied, but a
    // tap that lands as the last one arrives must not build observations
    // around files that don't exist yet.
    if ( pendingCount > 0 ) { return; }
    setIsCreatingObservations( true );
    const startedAt = Date.now( );
    let stepStartedAt = startedAt;
    // Milliseconds spent in each step, logged once when the import finishes
    // and again when its suggestions have all been fetched.
    const stepMs: Record<string, number> = {};
    const endStep = ( step: string ) => {
      const now = Date.now( );
      stepMs[step] = ( stepMs[step] || 0 ) + now - stepStartedAt;
      stepStartedAt = now;
    };
    // Crops confirmed in the bulk cropper finish writing in the background so
    // the cropper can advance to the next photo instantly. Let them land in
    // the store first, or we'd import the uncropped photos. Normally a no-op:
    // they finish while the user is still cropping.
    await awaitPendingGroupPhotoCrops( );
    endStep( "awaitCropsMs" );

    // Capture everything we need before navigating away, since exiting the
    // flow resets the store slice (groupedPhotos, pending deletion uris, etc.)
    // Read groupedPhotos from the store rather than the render closure, which
    // is stale if a background crop landed after the last render.
    const storedGroups = useStore.getState( ).groupedPhotos;

    // Photos handed to us by the share extension live in the App Group
    // container, which the main app can't read from after the extension goes
    // away, so they have to be staged into Documents before we import them.
    // A no-op for photos that came from the library or the camera.
    const movedGroups = await moveSharedGroupedPhotos( storedGroups );
    const groupsToImport = storedGroups.map( ( group, index ) => ( {
      ...group,
      photos: movedGroups[index].photos,
    } ) );
    setGroupedPhotos( groupsToImport );
    endStep( "moveSharedMs" );

    // Index these device photos as saved now, not when their observations
    // finish saving below. The user is sent to My Observations on the next
    // line while the rest of this runs in the background, so an import started
    // right after this one would otherwise open a picker that had read the
    // index before this import ever reached it, and offer the same photos
    // again. Groups that fail to import are taken back out below.
    //
    // Resolved per group and kept, rather than resolved again on failure:
    // exiting the flow clears the local-to-device URI mappings a photo that
    // isn't from the library relies on, so a second pass could no longer say
    // which device photo it came from.
    const devicePhotoUrisByGroup = groupsToImport.map(
      group => devicePhotoUrisFromGroup( group ),
    );
    recordUploadedDevicePhotoUris( realm, devicePhotoUrisByGroup.flat( ) );

    // Send the user to the Me page (My Observations) immediately. Observation
    // creation, saving, CV prefetch, and the optional delete-originals prompt
    // all continue in the background below.
    resetMyObsOffsetToRestore( );
    // Exiting drops the store's record of the files read below
    const releaseOriginals = holdImportedOriginals( );
    exitObservationFlow( );

    // Process in batches to avoid spawning hundreds of concurrent native image
    // resize operations (Photo.resizeImageForUpload) which exhausts resources.
    // Each batch is created, saved, located and handed to the CV prefetch
    // before the next one starts, so scoring the first observations begins
    // while the rest of the import is still being written. Waiting for the
    // whole import first meant a 100-photo import scored nothing until every
    // photo had been resized and saved — by which time the user was already
    // looking at Suggestions.
    const BATCH_SIZE = 10;
    // Groups resized at once within a batch. With all ten at once the resizes
    // added up to 3.1x the wall time (34 imports, Dec 19-20): only about three
    // made progress and the rest waited, at up to 11 s per 32 MP photo, each
    // holding its decoded image meanwhile.
    const CREATE_CONCURRENCY = 3;
    // Prefetches go through shared queues (on-device one at a time, online
    // three at a time), so every batch's CV work can be handed off as it lands.
    const prefetches: Promise<PrefetchTimings>[] = [];
    let firstSavedMs: number | null = null;
    const createTimings = { exifMs: 0, resizeMs: 0 };
    // Photos whose metadata could not be read are left out rather than imported
    // without it, and reported once at the end: a location silently missing
    // from an observation is invisible until long after the photo is gone.
    let failedCount = 0;
    // Their device photos were indexed as saved before the import started (see
    // above), so they have to be taken back out or the picker would go on
    // hiding photos that never became an observation.
    const failedDevicePhotoUris: string[] = [];
    let defaultsApplied = false;
    // One Photos-library transaction (and so one iOS consent alert) for the
    // whole import, however many batches its location writes arrive in.
    beginLocationWriteBatch( );
    try {
      for ( let i = 0; i < groupsToImport.length; i += BATCH_SIZE ) {
        const batch = groupsToImport.slice( i, i + BATCH_SIZE );
        // eslint-disable-next-line no-await-in-loop
        const batchResults = await mapWithConcurrency(
          batch,
          CREATE_CONCURRENCY,
          async ( group, batchIndex ): Promise<PromiseSettledResult<RealmObservationPojo>> => {
            try {
              // Photos nobody framed are imported at the framing the grid drew
              const framed = await frameUncroppedGroupPhotos(
                group,
                ( storedGroups[i + batchIndex]?.photos || [] ).map( photo => photo.image.uri ),
              );
              return {
                status: "fulfilled",
                value: await createObservationFromGroupedMedia( framed, createTimings ),
              };
            } catch ( reason ) {
              return { status: "rejected", reason };
            }
          },
        );
        endStep( "createMs" );
        const observationsToSave: RealmObservationPojo[] = [];
        for ( const [resultIndex, result] of batchResults.entries( ) ) {
          if ( result.status === "rejected" ) {
            failedCount += 1;
            failedDevicePhotoUris.push(
              ...( devicePhotoUrisByGroup[i + resultIndex] || [] ),
            );
            logger.error(
              "Failed to create an observation from imported media",
              result.reason,
            );
          } else {
            observationsToSave.push( {
              ...( defaultsApplied
                ? {}
                : firstObservationDefaults ),
              ...result.value,
            } );
            defaultsApplied = true;
          }
        }
        if ( observationsToSave.length === 0 ) {
          // eslint-disable-next-line no-continue
          continue;
        }

        // Save each observation and auto-fill tracked location for any that
        // ended up without one. Saves happen independently so a single failed
        // save can't abort the whole import (the observations that did save
        // would otherwise never reach the location auto-fill and would land
        // with no location). This runs before the ID requests below so
        // computer vision scoring (and its cache key) use the observation's
        // final location rather than no location.
        // eslint-disable-next-line no-await-in-loop
        const trackedLocationByUuid = await saveObservationsAndApplyTrackedLocation(
          observationsToSave,
          realm,
        );
        endStep( "saveAndLocateMs" );
        firstSavedMs ??= Date.now( ) - startedAt;

        // A bulk ID flow opened while this import is still running picks up
        // the new observations as they're saved, rather than only the ones
        // that existed when it opened.
        useStore.getState( ).appendBulkIdObservations( observationsToSave
          .map( obs => realm.objectForPrimaryKey<RealmObservation>( "Observation", obs.uuid ) )
          .filter( ( obs ): obs is RealmObservation => !!obs?.isValid( ) && !obs.taxon ) );

        // Mirror any auto-filled locations back onto the in-memory
        // observations so the CV prefetch (and its cache key) reflects the
        // observation's final location.
        const locatedObservations = observationsToSave.map( obs => {
          const trackedLocation = trackedLocationByUuid[obs.uuid];
          if ( !trackedLocation ) return obs;
          return {
            ...obs,
            latitude: trackedLocation.latitude,
            longitude: trackedLocation.longitude,
            ...( trackedLocation.accuracy != null
              ? { positional_accuracy: trackedLocation.accuracy }
              : {} ),
          };
        } );

        // Now that locations are populated, start scoring each new
        // observation's photo (offline + online), caching both so the
        // Suggestions screen loads instantly and no photo is ever scored
        // twice. Fire-and-forget so import isn't blocked on CV.
        prefetches.push( prefetchSuggestionsForObservations(
          queryClient,
          locatedObservations,
          realm,
        ) );
      }
    } finally {
      releaseOriginals( );
      await endLocationWriteBatch( );
      endStep( "locationWritesMs" );
    }

    const importedCount = groupsToImport.length - failedCount;
    logger.infoWithExtra( "group_import_timing", {
      groups: groupsToImport.length,
      photos: groupsToImport.reduce( ( n, group ) => n + ( group.photos?.length || 0 ), 0 ),
      failed: failedCount,
      totalMs: Date.now( ) - startedAt,
      firstSavedMs,
      ...stepMs,
      // Summed per photo across concurrent work, unlike the wall times above
      sumExifMs: createTimings.exifMs,
      sumResizeMs: createTimings.resizeMs,
    } );
    // So the next batch's cropper doesn't open on a photo it has to prepare
    // from scratch. Another import may have started while this one finished in
    // the background.
    preparePickerAfterImport( realm, ( ) => {
      const { groupedPhotos: grouped, photoLibraryUris } = useStore.getState( );
      return grouped.length > 0 || photoLibraryUris.length > 0;
    } ).catch( error => {
      logger.error( "Could not prepare the next photos after an import", error );
    } );
    Promise.all( prefetches ).then( results => {
      const sum = results.reduce( ( total, r ) => ( {
        count: total.count + r.count,
        offlineMs: total.offlineMs + r.offlineMs,
        onlineMs: total.onlineMs + r.onlineMs,
      } ), { count: 0, offlineMs: 0, onlineMs: 0 } );
      logger.infoWithExtra( "group_import_cv_timing", {
        observations: importedCount,
        scored: sum.count,
        // From the tap to the last suggestion cached
        totalMs: Date.now( ) - startedAt,
        avgOfflineMs: sum.count
          ? Math.round( sum.offlineMs / sum.count )
          : 0,
        avgOnlineMs: sum.count
          ? Math.round( sum.onlineMs / sum.count )
          : 0,
      } );
    } ).catch( error => logger.error( "Failed to prefetch group photo suggestions", error ) );

    if ( failedCount > 0 ) {
      forgetUploadedDevicePhotoUris( realm, failedDevicePhotoUris );
      logger.error(
        `Skipped ${failedCount} of ${groupsToImport.length} item(s): metadata unreadable`,
      );
      Alert.alert(
        t( "Something-went-wrong" ),
        t( "X-photos-could-not-be-imported-with-their-metadata", { count: failedCount } ),
      );
    }
  };

  return (
    <>
      <GroupPhotos
        byTaxon={byTaxon}
        canUndo={canUndo}
        clearSelection={clearSelection}
        combinePhotos={combinePhotos}
        discardImport={discardImport}
        duplicateItem={duplicateItem}
        editGif={setGifToEdit}
        flashListRef={flashListRef}
        groupedPhotos={displayedGroups}
        isCreatingObservations={isCreatingObservations}
        isDuplicatingPhotos={isDuplicatingPhotos}
        isPredictingTaxa={isPredicting}
        navBasedOnUserSettings={navBasedOnUserSettings}
        onScroll={onScroll}
        onViewableItemsChanged={onViewableItemsChanged}
        pendingCount={pendingCount}
        removeItem={removeItem}
        selectAllPhotos={selectAllPhotos}
        selectedObservations={selectedObservations}
        separateItem={separateItem}
        toggleByTaxon={toggleByTaxon}
        toggleSelected={toggleSelected}
        undo={undo}
      />
      {gifToEdit && (
        <VideoGifEditor
          key={gifToEdit.image.uri}
          photo={gifToEdit}
          onClose={closeGifEditor}
        />
      )}
    </>
  );
};

export default GroupPhotosContainer;
