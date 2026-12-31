import type { RouteProp } from "@react-navigation/native";
import { useNavigation, useRoute } from "@react-navigation/native";
import { applyGroupPhotosCrop } from "components/PhotoImporter/helpers/groupPhotoCrops";
import {
  Body2,
  Button,
  ViewWrapper,
} from "components/SharedComponents";
import { holdFullSizeImages } from "components/SharedComponents/CachedImage";
import CropBackButton from "components/SharedComponents/ImageCrop/CropBackButton";
import findGroupedPhotoByDisplayUri
  from "components/SharedComponents/ImageCrop/findGroupedPhotoByDisplayUri";
import { isCroppable } from "components/SharedComponents/ImageCrop/groupCropResume";
import ImageCropView from "components/SharedComponents/ImageCrop/ImageCropView";
import { preloadGroupedPhoto } from "components/SharedComponents/ImageCrop/keepCropPreloads";
import { View } from "components/styledComponents";
import cloneDeep from "lodash/cloneDeep";
import type { SharedStackParamList } from "navigation/types";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  InteractionManager,
} from "react-native";
import ObservationPhoto from "realmModels/ObservationPhoto";
import Photo from "realmModels/Photo";
import { getAnimalCrop, saveAnimalCrop } from "sharedHelpers/animalCropLog";
import cropImageFile from "sharedHelpers/cropImageFile";
import { cropOriginalUriFromPath } from "sharedHelpers/cropPhotoMetadata";
import { noteCropPrepareShown } from "sharedHelpers/cropPrepareStats";
import {
  resolveDevicePhotoUriFromGroupedPhoto,
} from "sharedHelpers/deleteDevicePhotosDuringObservationPrep";
import editLibraryPhoto from "sharedHelpers/editLibraryPhoto";
import { copyFocusDistance } from "sharedHelpers/focusDistance";
import type { PreloadResult } from "sharedHelpers/imageCropPreload";
import {
  PRELOAD_CONCURRENCY,
  PRELOAD_LOOKAHEAD,
  preloadCache,
  releaseCropSource,
  takeCropRequestedAt,
} from "sharedHelpers/imageCropPreload";
import imageFileSize from "sharedHelpers/imageFileSize";
import { saveImportCrop } from "sharedHelpers/importCropSamples";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import { log } from "sharedHelpers/logger";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import type { ObservationPhotoCropSource } from "sharedHelpers/observationPhotoCropPreload";
import {
  loadObservationPhotoForCrop,
  observationPhotoCropSource,
  takePreparedObservationPhoto,
} from "sharedHelpers/observationPhotoCropPreload";
import { trackGroupPhotoCrop } from "sharedHelpers/pendingGroupPhotoCrops";
import { requestQueuedDeletionAlbumSync } from "sharedHelpers/queuedDeletionAlbum";
import { addRemovedGroupPhotoUris } from "sharedHelpers/removedGroupPhotoUris";
import useExitObservationFlow from "sharedHooks/useExitObservationFlow";
import useTranslation from "sharedHooks/useTranslation";
import useStore from "stores/useStore";
import colors from "styles/tailwindColors";
import * as uuid from "uuid";

type Route = RouteProp<SharedStackParamList, "ImageCropEditor">;

const logger = log.extend( "ImageCropEditor" );

// How many of those to also decode off-screen (see ImageCropView's warmUris).
// A decoded full-resolution photo is ~130MB, so only the next one.
const DECODE_LOOKAHEAD = 1;
// How long the framing has to stay put before it's saved for resuming
const RESUME_CROP_SAVE_DELAY_MS = 1000;
// Above this, the wait for a photo is long enough for the user to see a
// spinner, and worth a line in the app log saying which stage it went on.
// Below it, logging every photo of a 200-photo bulk crop would say nothing.
// Raised from 400ms once the preload work landed: half of the 281 lines this
// wrote were under a second, so clearing the bar had stopped meaning slow and
// the marker was the largest group in the log without distinguishing anything.
const SLOW_PHOTO_MS = 1500;

const WHOLE_FRAME: NormalizedCrop = {
  x: 0, y: 0, w: 1, h: 1,
};

const { useRealm } = RealmContext;

const ImageCropEditor = ( ) => {
  const realm = useRealm( );
  const navigation = useNavigation( );
  const { params } = useRoute<Route>( );
  const { t } = useTranslation( );
  const exitObservationFlow = useExitObservationFlow( );
  const currentObservation = useStore( state => state.currentObservation );
  const updateObservationKeys = useStore( state => state.updateObservationKeys );
  const deletePhotoFromObservation = useStore( state => state.deletePhotoFromObservation );
  const groupedPhotos = useStore( state => state.groupedPhotos );
  const setGroupedPhotos = useStore( state => state.setGroupedPhotos );
  const addPendingGroupPhotoDeletionUris = useStore(
    state => state.addPendingGroupPhotoDeletionUris,
  );
  const setGroupCropResume = useStore( state => state.setGroupCropResume );

  const context = params?.context;
  const observationPhotoUuid = params?.observationPhotoUuid;
  const onCropSaved = params?.onCropSaved;
  const cropImport = params?.cropImport ?? false;
  const cvOnly = params?.cvOnly ?? false;
  const applyBrightness = params?.applyBrightness ?? false;

  // The photo currently being cropped and the rest of the bulk crop queue.
  // Held in state rather than read from route params on every render because a
  // bulk crop advances by swapping these in place (see finishOrAdvance).
  const [imageUri, setImageUri] = useState( params?.imageUri );
  const [pendingImageUris, setPendingImageUris] = useState<string[]>(
    params?.pendingImageUris ?? [],
  );

  // Cropping a whole import (cropImport) takes its queue from the store rather
  // than a fixed list of uris, because the photos are still being copied out
  // of the library while the user crops: a photo joins the queue when its file
  // lands. Photos already in the grid before this batch was picked, and the
  // ones this editor has already shown, are what it has to skip.
  const [visitedUris, setVisitedUris] = useState<Set<string>>( ( ) => new Set( [
    ...( params?.skipUris ?? [] ),
    ...( params?.imageUri
      ? [params.imageUri]
      : [] ),
  ] ) );
  const markVisited = useCallback( ( uri: string ) => setVisitedUris( uris => ( uris.has( uri )
    ? uris
    : new Set( uris ).add( uri ) ) ), [] );
  // Landed photos in grid order, up to the first one still copying, so photos
  // are preloaded in the order they're shown (newest first) rather than in
  // whatever order their copies land.
  const importedUris = useMemo( ( ) => {
    if ( !cropImport ) return [];
    const croppable = groupedPhotos.flatMap( group => group.photos ?? [] ).filter( isCroppable );
    const firstPending = croppable.findIndex( photo => photo.pending );
    return ( firstPending === -1
      ? croppable
      : croppable.slice( 0, firstPending ) ).map( photo => photo.image.uri );
  }, [cropImport, groupedPhotos] );
  // Only media this editor would actually open counts as something to wait
  // for. A video transcoding into a GIF is not: waiting on it left the bulk
  // crop of an import sitting on a black spinner for the length of the
  // transcode, and for good when the extraction never came back. Its GIF is
  // shown if it lands while there are still photos to crop.
  const importIsPending = useMemo( ( ) => cropImport && groupedPhotos.some(
    group => ( group.photos ?? [] ).some(
      photo => photo.pending && isCroppable( photo ),
    ),
  ), [cropImport, groupedPhotos] );
  // Shown in grid order (newest first), not the order the copies land in: the
  // next photo is the first one left in the grid, waited on while it copies.
  const nextImportUri = useMemo( ( ) => {
    const next = cropImport && groupedPhotos
      .flatMap( group => group.photos ?? [] )
      .find( photo => isCroppable( photo ) && !visitedUris.has( photo.image.uri ) );
    return next && !next.pending
      ? next.image.uri
      : undefined;
  }, [cropImport, groupedPhotos, visitedUris] );

  // An import queue has nothing to show before its first photo has been copied,
  // or between photos while the rest are still copying. Take the next photo the
  // store has during render, like the preload seed below, so a photo that has
  // already landed is never behind a frame of spinner.
  if ( cropImport && !imageUri && nextImportUri ) {
    markVisited( nextImportUri );
    setImageUri( nextImportUri );
  }

  // Resolve the crop source URI and any previously-saved crop for the current
  // image. Pure read of props/store, shared by the synchronous cache seed and
  // the async load effect below.
  const resolveCropContext = useCallback( ( ): ObservationPhotoCropSource => {
    if ( !imageUri ) {
      return { cropSourceUri: "", existingSavedCrop: null };
    }
    if ( cvOnly ) {
      return { cropSourceUri: imageUri, existingSavedCrop: getAnimalCrop( imageUri ) };
    }
    if ( context === "observationEdit" && observationPhotoUuid && currentObservation ) {
      const obsPhoto = currentObservation.observationPhotos?.find(
        op => op.uuid === observationPhotoUuid,
      );
      if ( obsPhoto?.photo ) return observationPhotoCropSource( obsPhoto, imageUri );
    } else if ( context === "groupPhotos" ) {
      const groupedPhoto = findGroupedPhotoByDisplayUri( groupedPhotos, imageUri );
      if ( groupedPhoto ) {
        return {
          cropSourceUri: groupedPhoto.image.cropOriginalUri || imageUri,
          existingSavedCrop: groupedPhoto.image.crop ?? null,
        };
      }
    }
    return { cropSourceUri: imageUri, existingSavedCrop: null };
  }, [context, currentObservation, cvOnly, groupedPhotos, imageUri, observationPhotoUuid] );

  // An observation's photo is loaded afresh each time it's opened: a load kept
  // from before may be of the upload-sized copy, from cropping it only for
  // computer vision or from when its library original couldn't be had. The
  // exception is one prepared as the photo was opened just now (EvidenceList),
  // unless the photo has changed since.
  useState( ( ) => {
    if ( context !== "observationEdit" || !imageUri ) return;
    if ( !takePreparedObservationPhoto( imageUri, resolveCropContext( ) ) ) {
      preloadCache.delete( imageUri );
    }
  } );

  const [localImageUri, setLocalImageUri] = useState<string | null>( null );
  // What the cropper draws: the display-sized file the preload decoded out of
  // the original. The crop is still applied to localImageUri, and both describe
  // the same frame, so every transform below is unaffected by the difference.
  const [displayImageUri, setDisplayImageUri] = useState<string | null>( null );
  const [imageSize, setImageSize] = useState<{ w: number; h: number } | null>( null );
  const [detectedCrop, setDetectedCrop] = useState<NormalizedCrop | null>( null );
  const [savedInitialCrop, setSavedInitialCrop] = useState<NormalizedCrop | null>( null );
  const [loadingSource, setLoadingSource] = useState( true );
  // A photo this screen could not read at all, as opposed to one still
  // loading. The two are the same black screen with a spinner on it otherwise,
  // so a photo whose file holds no readable image left the cropper spinning
  // for good with nothing to say why.
  const [sourceFailed, setSourceFailed] = useState( false );
  const [seededUri, setSeededUri] = useState<string | null>( null );

  // When the editor switched to this photo, and whether its preload had
  // already finished by then -- the two things that decide whether advancing a
  // bulk crop shows a spinner at all. Reported once the photo is on screen.
  const shownAt = useRef( 0 );
  const shownFromCache = useRef( false );
  const loggedWaitFor = useRef<string | null>( null );
  // How many of the upcoming photos had finished preloading when this one was
  // shown, i.e. how much of the lookahead the user had banked.
  const shownBuffered = useRef( 0 );
  // Every photo's wait in this bulk crop, fast ones included, for
  // crop_session_summary: crop_photo_slow only sees the slow ones, so it can't
  // say how often a photo was ready in time.
  const [cropRequestedAt] = useState( ( ) => ( context === "groupPhotos"
    ? takeCropRequestedAt( )
    : 0 ) );
  // dwellMs is how long the user spent on the photo once it was drawn, and
  // prepareMs what its preload cost: a run of photos whose dwell is shorter
  // than their prepare drains the lookahead however deep it is, so the two
  // side by side say whether the fix is preloading sooner or preparing faster.
  //
  // A wait splits three ways, which crop_session_summary totals: advanceMs,
  // from leaving the last photo to this one being chosen (its copy out of the
  // library, which the editor waits on before it can choose it);
  // prepareWaitMs, from being chosen to its preload finishing; displayMs,
  // from then to its decode, which is the drawing.
  const session = useRef<{
    waitMs: number;
    advanceMs: number | null;
    prepareWaitMs: number;
    displayMs: number;
    buffered: number;
    preloaded: boolean;
    prepareMs: number | null;
    freeMB?: number;
    footprintMB?: number;
    dwellMs?: number;
  }[]>( [] );
  const decodedAt = useRef( 0 );
  const firstFromTapMs = useRef<number | null>( null );
  // When the user left the last photo
  const leftAt = useRef( 0 );
  // When this screen first rendered, for how much of the first photo's wait
  // was the screen change itself
  const [mountedAt] = useState( ( ) => Date.now( ) );
  // Tells photos cropped together apart from others in the detector's training
  // data
  const [sessionId] = useState( ( ) => uuid.v4( ) );

  // Seed state from the preload cache during render, before the first paint of
  // each image, so mounting the editor (and advancing to the next photo in a
  // bulk crop) shows an already-preloaded image immediately instead of painting
  // a spinner, or the previous photo, while the async effect below re-reads the
  // same cached data.
  if ( imageUri && seededUri !== imageUri ) {
    setSeededUri( imageUri );
    const cached = preloadCache.get( imageUri );
    shownAt.current = Date.now( );
    shownFromCache.current = !!cached;
    shownBuffered.current = ( cropImport
      ? importedUris.filter( uri => !visitedUris.has( uri ) )
      : pendingImageUris
    ).filter( uri => uri !== imageUri && preloadCache.has( uri ) ).length;
    const { existingSavedCrop } = resolveCropContext( );
    setLocalImageUri( cached?.localUri ?? null );
    setDisplayImageUri( cached?.displayUri ?? null );
    setImageSize( cached?.size ?? null );
    setSavedInitialCrop( cached
      ? existingSavedCrop
      : null );
    setDetectedCrop( cached
      ? existingSavedCrop ?? cached.crop
      : null );
    setLoadingSource( !cached );
    setSourceFailed( false );
  }

  // One line per photo the user actually waited on, saying how the wait split
  // between the preload's stages and the decode -- the wait between photos in
  // a bulk crop is whatever of that was still outstanding when they advanced.
  const handleDecoded = useCallback( ( decodeMs: number ) => {
    if ( !imageUri || loggedWaitFor.current === imageUri || !shownAt.current ) {
      return;
    }
    loggedWaitFor.current = imageUri;
    noteCropPrepareShown( imageUri );
    decodedAt.current = Date.now( );
    const totalMs = decodedAt.current - shownAt.current;
    if ( !session.current.length && cropRequestedAt ) {
      firstFromTapMs.current = Date.now( ) - cropRequestedAt;
    }
    const timing = preloadCache.get( imageUri )?.timing;
    // Unknown without a preload: the editor read the photo itself, and that
    // counts as drawing
    const readyAt = timing && timing.finishedAt > shownAt.current
      ? timing.finishedAt
      : shownAt.current;
    session.current.push( {
      waitMs: totalMs,
      // leftAt still holds the leave that led here: the next is after this
      advanceMs: leftAt.current
        ? shownAt.current - leftAt.current
        : null,
      prepareWaitMs: readyAt - shownAt.current,
      displayMs: decodedAt.current - readyAt,
      buffered: shownBuffered.current,
      preloaded: shownFromCache.current,
      prepareMs: timing
        ? timing.exportMs + timing.prepareMs
        : null,
      freeMB: timing?.source?.freeMB,
      footprintMB: timing?.source?.footprintMB,
    } );
    if ( totalMs < SLOW_PHOTO_MS ) {
      return;
    }
    logger.infoWithExtra( "crop_photo_slow", {
      totalMs,
      decodeMs,
      // A photo whose preload had landed before the user advanced starts with
      // everything it needs, so anything left is decode and paint.
      preloaded: shownFromCache.current,
      // How long before the editor needed it the preload finished. Negative
      // means the photo was asked for before its load was done, and the
      // difference is what the spinner was for.
      readyMs: timing
        ? shownAt.current - timing.finishedAt
        : null,
      // How long before the editor needed it the preload was asked for.
      // Negative or near zero means the lookahead never reached this photo
      // (nothing asked for it until it was on screen); well ahead with a
      // negative readyMs means it was asked for in time but took too long.
      requestedAheadMs: timing
        ? shownAt.current - timing.requestedAt
        : null,
      // Time it sat in the JS preload queue behind other photos
      queuedMs: timing?.queuedMs ?? null,
      exportMs: timing?.exportMs ?? null,
      // Where exportMs went for it (NoteCropOrigin). Null for a file already in
      // the app
      origin: timing?.origin ?? null,
      prepareMs: timing?.prepareMs ?? null,
      // Native split of prepareMs: waits (queue, lock) versus work
      stageMs: timing?.stageMs ?? null,
      // What was decoded and how (draw is most of a slow prepare, and depends
      // on these): type, bit depth, profile, bytes, decoded format, HDR
      source: timing?.source ?? null,
      megapixels: imageSize
        ? Math.round( ( imageSize.w * imageSize.h ) / 1e5 ) / 10
        : null,
      concurrency: PRELOAD_CONCURRENCY,
      // Only groupPhotos preloads ahead
      context: context ?? null,
    } );
  }, [context, cropRequestedAt, imageSize, imageUri] );

  // Called whenever the user leaves a photo (crop or delete), to record how
  // long they looked at it after it was drawn.
  const noteDwell = useCallback( ( ) => {
    const last = session.current[session.current.length - 1];
    if ( last && last.dwellMs === undefined && loggedWaitFor.current === imageUri ) {
      last.dwellMs = Date.now( ) - decodedAt.current;
    }
    leftAt.current = Date.now( );
  }, [imageUri] );

  // One line per bulk crop, when the editor closes: how many photos were ready
  // when shown, how long the rest were waited on, and how much lookahead was
  // banked at each photo -- a wait after a full buffer says preload further
  // ahead; one that never had a buffer says each prepare is slower than the
  // user crops.
  useEffect( ( ) => ( ) => {
    const photos = session.current;
    if ( context !== "groupPhotos" || !photos.length ) {
      return;
    }
    const waits = photos.map( photo => photo.waitMs );
    const sum = ( values: ( number | null )[] ) => values
      .reduce<number>( ( total, value ) => total + ( value ?? 0 ), 0 );
    const median = ( values: ( number | null | undefined )[] ) => {
      const sorted = values
        .filter( ( v ): v is number => typeof v === "number" )
        .sort( ( a, b ) => a - b );
      return sorted.length
        ? sorted[Math.floor( sorted.length / 2 )]
        : null;
    };
    logger.infoWithExtra( "crop_session_summary", {
      photos: photos.length,
      preloaded: photos.filter( photo => photo.preloaded ).length,
      waitedOver300: waits.filter( ms => ms >= 300 ).length,
      waitedOverSlow: waits.filter( ms => ms >= SLOW_PHOTO_MS ).length,
      sumWaitMs: waits.reduce( ( sum, ms ) => sum + ms, 0 ),
      maxWaitMs: Math.max( ...waits ),
      firstWaitMs: waits[0],
      // From the Done (or crop) tap, the copy out of the library included
      firstFromTapMs: firstFromTapMs.current,
      // Of that, from the tap to this screen first rendering
      screenMs: cropRequestedAt
        ? mountedAt - cropRequestedAt
        : null,
      // Where every wait went (see session above)
      sumAdvanceMs: sum( photos.map( photo => photo.advanceMs ) ),
      sumPrepareWaitMs: sum( photos.map( photo => photo.prepareWaitMs ) ),
      sumDisplayMs: sum( photos.map( photo => photo.displayMs ) ),
      lookahead: PRELOAD_LOOKAHEAD,
      concurrency: PRELOAD_CONCURRENCY,
      // A median dwell under the median prepare (divided by concurrency) means
      // the user out-crops the preloader and the buffer must eventually drain
      medianDwellMs: median( photos.map( photo => photo.dwellMs ) ),
      medianPrepareMs: median( photos.map( photo => photo.prepareMs ) ),
      // The tightest memory any prepare started with, and the app's highest
      // footprint as one started: iOS kills the app for memory without a trace,
      // so the last summary before a kill is the only reading of how close
      // it came. -1 is unknown.
      minFreeMB: Math.min( ...photos.map( photo => photo.freeMB ?? Infinity ) ),
      peakFootprintMB: Math.max( -1, ...photos.map( photo => photo.footprintMB ?? -1 ) ),
      // waitMs:bufferedAhead:dwellMs:prepareMs per photo, in the order shown
      // (an empty field is unknown)
      perPhoto: photos.slice( 0, 300 )
        .map( photo => [
          photo.waitMs,
          photo.buffered,
          photo.dwellMs ?? "",
          photo.prepareMs ?? "",
        ].join( ":" ) ).join( "," ),
    } );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [] );

  useEffect( ( ) => {
    navigation.setOptions( { headerShown: false } );
  }, [navigation] );

  // The crop the user had framed, unsaved, on the photo this cropper was left
  // on, so resuming shows it as they left it rather than re-framed from scratch.
  const [restoredCrop] = useState( ( ) => {
    const resume = useStore.getState( ).groupCropResume;
    return context === "groupPhotos" && resume?.crop && resume.imageUri === params?.imageUri
      ? { uri: resume.imageUri, crop: resume.crop }
      : null;
  } );
  const [draftCrop, setDraftCrop] = useState( restoredCrop );
  // The same, for the callbacks below to read without depending on it
  const draftCropRef = useRef( restoredCrop );
  const handleCropChange = useCallback( ( crop: NormalizedCrop ) => {
    if ( !imageUri ) return;
    draftCropRef.current = { uri: imageUri, crop };
    setDraftCrop( draftCropRef.current );
  }, [imageUri] );

  // A Group Photos crop keeps its place in the store (persisted, so it
  // survives an app kill) until it finishes, so opening the cropper again from
  // Group Photos resumes it (groupCropResume).
  const doneRef = useRef( false );
  const resumeCropFor = useCallback( ( uri: string | undefined ) => (
    draftCropRef.current?.uri === uri
      ? draftCropRef.current?.crop
      : undefined
  ), [] );
  useEffect( ( ) => {
    if ( context !== "groupPhotos" || doneRef.current ) {
      return;
    }
    // Keep the route on the current photo too, so a remount (the tab tree
    // unmounts while the user is away from it) picks up here, not at the start
    navigation.setParams( { imageUri, pendingImageUris, skipUris: [...visitedUris] } );
    setGroupCropResume( {
      imageUri,
      pendingImageUris,
      cropImport,
      skipUris: [...visitedUris],
      crop: resumeCropFor( imageUri ),
    } );
  }, [
    context,
    cropImport,
    imageUri,
    navigation,
    pendingImageUris,
    resumeCropFor,
    setGroupCropResume,
    visitedUris,
  ] );

  // The framing changes on every drag and pinch, and groupCropResume is
  // persisted whole -- with both lists of the bulk crop's photos -- so writing
  // it each time re-serialized and rewrote hundreds of URIs per gesture. The
  // framing is saved once the user pauses, and when the app leaves the
  // foreground or the editor closes, which is all resuming it needs.
  const saveResumeCrop = useCallback( ( ) => {
    if ( context !== "groupPhotos" || doneRef.current ) {
      return;
    }
    const resume = useStore.getState( ).groupCropResume;
    if ( !resume || resume.imageUri !== imageUri ) {
      return;
    }
    const crop = resumeCropFor( imageUri );
    if ( resume.crop === crop ) {
      return;
    }
    setGroupCropResume( { ...resume, crop } );
  }, [context, imageUri, resumeCropFor, setGroupCropResume] );
  useEffect( ( ) => {
    const timer = setTimeout( saveResumeCrop, RESUME_CROP_SAVE_DELAY_MS );
    return ( ) => clearTimeout( timer );
  }, [draftCrop, saveResumeCrop] );
  useEffect( ( ) => {
    const subscription = AppState.addEventListener( "change", state => {
      if ( state !== "active" ) saveResumeCrop( );
    } );
    return ( ) => {
      subscription.remove( );
      saveResumeCrop( );
    };
  }, [saveResumeCrop] );

  // Local files of the upcoming photos whose preload has finished, handed to
  // ImageCropView so it can decode them before the user advances.
  const [warmUris, setWarmUris] = useState<string[]>( [] );
  // Keep what those decode, so showing the photo doesn't decode it again
  useEffect( ( ) => (
    context === "groupPhotos"
      ? holdFullSizeImages( )
      : undefined
  ), [context] );

  const applyPreloadResult = useCallback( (
    result: PreloadResult,
    existingSavedCrop: NormalizedCrop | null,
  ) => {
    setLocalImageUri( result.localUri );
    setDisplayImageUri( result.displayUri );
    setImageSize( result.size );
    if ( existingSavedCrop ) {
      setSavedInitialCrop( existingSavedCrop );
    }
    setDetectedCrop( existingSavedCrop ?? result.crop );
    setLoadingSource( false );
  }, [] );

  useEffect( ( ) => {
    if ( !imageUri ) {
      return ( ) => {};
    }

    const source = resolveCropContext( );
    const { cropSourceUri, existingSavedCrop } = source;

    // Always go through enqueuePreload, even for a URI the cache already holds
    // (it resolves from the cache without reloading anything). Bailing out on
    // a cache hit assumed the render-time seed had applied it, but this effect
    // re-runs on any store write — resolveCropContext reads the store — and a
    // re-run cancels the load in flight. When that cancelled load is what
    // filled the cache, there was nothing left to apply it or to clear
    // loadingSource, so the screen sat on its spinner forever.
    let cancelled = false;

    ( async ( ) => {
      try {
        // Reuse an in-flight or queued preload for this URI (kicked off before
        // navigation) instead of starting a second, contending load of it.
        const result = await loadObservationPhotoForCrop( imageUri, source );
        if ( cancelled ) {
          return;
        }
        if ( !result ) {
          // The screen can only show its spinner without an image to crop, so
          // a load that fails silently is indistinguishable from one still
          // running. Say which photo it was.
          logger.error( `Could not load an image to crop (source ${cropSourceUri})` );
          setImageSize( null );
          setSourceFailed( true );
          return;
        }
        applyPreloadResult( result, existingSavedCrop );
      } catch ( error ) {
        if ( !cancelled ) {
          logger.error( "Failed to load an image to crop", error );
          setLocalImageUri( null );
          setDisplayImageUri( null );
          setSourceFailed( true );
        }
      } finally {
        if ( !cancelled ) {
          setLoadingSource( false );
        }
      }
    } )( );

    return ( ) => {
      cancelled = true;
    };
  }, [applyPreloadResult, imageUri, resolveCropContext] );

  // Preload only the next couple of pending images (local file export +
  // subject detection, via enqueuePreload) as soon as this
  // screen mounts, rather than the whole remaining batch — a bulk crop can
  // span dozens of photos, and preloading them all wastes work on photos the
  // user may delete or never reach. Advancing drops one uri from the queue and
  // re-runs this, so the lookahead slides forward as the user advances.
  // The immediately-next photo is started right away, because how long the
  // spinner sits between photos is exactly how much of its load is still
  // outstanding when the user taps the checkmark. The rest of the lookahead is
  // deferred past interactions so the burst doesn't contend with painting the
  // current image.
  useEffect( ( ) => {
    const upcomingUris = cropImport
      ? importedUris.filter( uri => !visitedUris.has( uri ) )
      : pendingImageUris;
    const setWarmUrisTo = ( uris: string[] ) => setWarmUris(
      prev => ( prev.length === uris.length && prev.every( ( u, i ) => u === uris[i] )
        ? prev
        : uris ),
    );
    if ( !upcomingUris.length || context !== "groupPhotos" ) {
      // Nothing left to come: stop holding the last photos in memory.
      setWarmUrisTo( [] );
      return ( ) => {};
    }
    let cancelled = false;
    // Hand ImageCropView whichever of the next photos are ready to decode. Runs
    // again as each preload lands, so a photo starts decoding as soon as its
    // file exists rather than waiting for the whole lookahead.
    const syncWarmUris = ( ) => {
      if ( cancelled ) {
        return;
      }
      const uris = upcomingUris
        .slice( 0, DECODE_LOOKAHEAD )
        .map( uri => preloadCache.get( uri )?.displayUri )
        .filter( ( uri ): uri is string => !!uri );
      setWarmUrisTo( uris );
    };
    // enqueuePreload dedupes against its cache, its in-flight loads and its
    // queue, so re-enqueueing on every re-run costs nothing.
    const preload = ( uri: string ) => {
      preloadGroupedPhoto( uri, groupedPhotos ).then( syncWarmUris, ( ) => {} );
    };
    syncWarmUris( );
    preload( upcomingUris[0] );
    // The next PRELOAD_LOOKAHEAD in all, as keepCropPreloads keeps them while
    // this screen is closed
    const handle = InteractionManager.runAfterInteractions( ( ) => {
      upcomingUris.slice( 1, PRELOAD_LOOKAHEAD ).forEach( preload );
    } );
    return ( ) => {
      cancelled = true;
      handle.cancel( );
    };
  }, [context, cropImport, groupedPhotos, importedUris, pendingImageUris, visitedUris] );

  const labels = useMemo( ( ) => ( {
    confirm: t( "SAVE-CROP" ),
    delete: t( "Delete-photo" ),
    instructions: t( "CROP-DRAG-HINT" ),
  } ), [t] );

  // Advance to the next photo in place instead of navigation.replace: a stack
  // replace tears the editor down and rebuilds it, and plays both the screen
  // transition and the fade in/out, which is most of the delay between photos
  // in a bulk crop. Swapping the uri keeps the mounted cropper (ImageCropView
  // resets itself when sourceUri changes), so a preloaded next image appears on
  // the next frame.
  const finishOrAdvance = useCallback( ( savedPhotoUri?: string ) => {
    noteDwell( );
    if ( pendingImageUris.length ) {
      setImageUri( pendingImageUris[0] );
      setPendingImageUris( uris => uris.slice( 1 ) );
      return;
    }
    if ( cropImport ) {
      // Whichever photo comes next is picked during render: the next one the
      // import has landed, or none while the rest are still copying.
      if ( imageUri ) {
        markVisited( imageUri );
      }
      setImageUri( undefined );
      return;
    }
    doneRef.current = true;
    setGroupCropResume( null );
    onCropSaved?.( savedPhotoUri );
    navigation.goBack( );
  }, [
    cropImport,
    imageUri,
    markVisited,
    navigation,
    noteDwell,
    onCropSaved,
    pendingImageUris,
    setGroupCropResume,
  ] );

  // The import has nothing left to crop: the last photo has been cropped, or
  // the ones the user was waiting on failed to copy.
  useEffect( ( ) => {
    if ( !cropImport || imageUri || importIsPending || nextImportUri ) {
      return;
    }
    doneRef.current = true;
    setGroupCropResume( null );
    onCropSaved?.( );
    navigation.goBack( );
  }, [
    cropImport,
    imageUri,
    importIsPending,
    navigation,
    nextImportUri,
    onCropSaved,
    setGroupCropResume,
  ] );

  // A removed photo is queued for the imported album at once, but the Photos
  // library write waits until the editor closes, as in Group Photos, so it
  // doesn't land while the user is on the next photo of a bulk crop.
  const deletedDevicePhotos = useRef( false );
  useEffect( ( ) => ( ) => {
    if ( deletedDevicePhotos.current ) requestQueuedDeletionAlbumSync( );
  }, [] );

  const handleDelete = useCallback( ( ) => {
    if ( context === "groupPhotos" && imageUri ) {
      const groupedPhoto = findGroupedPhotoByDisplayUri( groupedPhotos, imageUri );
      if ( groupedPhoto ) {
        const deviceUri = resolveDevicePhotoUriFromGroupedPhoto( groupedPhoto );
        if ( deviceUri ) {
          addPendingGroupPhotoDeletionUris( [deviceUri] );
          // Same as removing from the Group Photos grid: record it rather than
          // deleting it, so the photo stays hidden from the photo picker and
          // lands in the imported album (removedGroupPhotoUris.ts).
          addRemovedGroupPhotoUris( [deviceUri] );
          deletedDevicePhotos.current = true;
        }
      }
      const remainingGroups = groupedPhotos
        .map( group => {
          const photos = group.photos?.filter(
            photo => photo.image.uri !== imageUri,
          );
          if ( !photos?.length ) {
            // If the group had a sound, keep it as a sound-only item
            return group.soundUri
              ? { soundUri: group.soundUri, timestamp: group.timestamp }
              : null;
          }
          return photos
            ? { ...group, photos }
            : group;
        } )
        .filter( Boolean ) as typeof groupedPhotos;
      // Deleting every photo leaves nothing to import: discard the import, the
      // same as backing out of Group Photos, and go to the Me tab.
      if ( remainingGroups.length === 0 ) {
        doneRef.current = true;
        setGroupCropResume( null );
        exitObservationFlow( );
        return;
      }
      setGroupedPhotos( remainingGroups );
      finishOrAdvance( );
      return;
    }

    if ( context === "observationEdit" && observationPhotoUuid && currentObservation ) {
      const obsPhoto = currentObservation.observationPhotos?.find(
        op => op.uuid === observationPhotoUuid,
      );
      const uriToDelete = obsPhoto?.photo
        ? Photo.displayCropSourcePhoto( obsPhoto.photo )
        : localImageUri;
      if ( uriToDelete ) {
        // Pass realm so the saved record goes with the file: otherwise the
        // observation keeps a photo whose file is gone and never uploads.
        // Only drop it from the observation once the server no longer has it.
        ObservationPhoto.deletePhoto( uriToDelete, currentObservation, realm )
          .then( ( ) => deletePhotoFromObservation( uriToDelete ) )
          .catch( deletePhotoError => {
            logger.error( "Failed to delete photo", deletePhotoError );
            Alert.alert(
              t( "Failed-to-delete-photo" ),
              t( "Please-try-again-when-you-are-connected-to-the-internet" ),
            );
          } );
      }
      onCropSaved?.( );
      navigation.goBack( );
    }
  }, [
    addPendingGroupPhotoDeletionUris,
    context,
    currentObservation,
    deletePhotoFromObservation,
    exitObservationFlow,
    finishOrAdvance,
    groupedPhotos,
    imageUri,
    localImageUri,
    navigation,
    observationPhotoUuid,
    onCropSaved,
    realm,
    setGroupCropResume,
    setGroupedPhotos,
    t,
  ] );

  // Writes the edited file and points the observation photo at it. The new file
  // has a new uri, which is what makes every view of the photo redraw.
  // onWritten gets that uri before any view does.
  const replaceObservationPhoto = useCallback( async (
    source: { uri: string; size: { w: number; h: number }; existingOriginal: boolean },
    crop: NormalizedCrop,
    brightness: number,
    onWritten?: ( newUri: string ) => void,
  ): Promise<string | null> => {
    const croppedUri = await cropImageFile(
      source.uri,
      crop,
      source.size.w,
      source.size.h,
      undefined,
      brightness,
    );
    const obs = cloneDeep( currentObservation );
    const idx = obs?.observationPhotos?.findIndex(
      op => op.uuid === observationPhotoUuid,
    ) ?? -1;
    if ( idx < 0 || !obs?.observationPhotos ) return null;
    const existingPhoto = obs.observationPhotos[idx].photo;
    const cropOriginalLocalFilePath = await Photo.preserveCropOriginal(
      source.uri,
      source.existingOriginal
        ? existingPhoto
        : undefined,
    );
    const resizedPath = await Photo.resizeImageForUpload( croppedUri );
    // The crop loses Canon's MakerNote, which only the original has
    await copyFocusDistance( source.uri, resizedPath );
    const newUri = Photo.getLocalPhotoUri( resizedPath ) ?? resizedPath;
    onWritten?.( newUri );
    obs.observationPhotos = [...obs.observationPhotos];
    obs.observationPhotos[idx] = {
      ...obs.observationPhotos[idx],
      _updated_at: new Date( ),
      photo: {
        ...existingPhoto,
        localFilePath: resizedPath,
        cropOriginalLocalFilePath,
        ...Photo.cropMetadataFromNormalizedCrop( crop ),
        // Baked into the cropped file, not the crop original, so a save
        // to Photos can apply it as an edit over the original
        cropBrightness: brightness,
        _updated_at: new Date( ),
      },
    };
    const editedObsPhoto = obs.observationPhotos[idx];
    // Saved right away rather than with the rest of the observation's changes,
    // so the grid and the observation show the edit however the user leaves
    const saved = ObservationPhoto.savePhotoEdit( obs.uuid, editedObsPhoto, realm );
    updateObservationKeys( { observationPhotos: obs.observationPhotos }, !saved );
    void editLibraryPhoto( {
      deviceUri: editedObsPhoto.originalDevicePhotoUri,
      originalUri: cropOriginalUriFromPath( cropOriginalLocalFilePath ),
      // An already cropped photo that lost its original was brightened as it
      // is, so the crop doesn't describe the library's original
      preferLibraryOriginal: source.existingOriginal || !Photo.savedNormalizedCrop( existingPhoto ),
      crop,
      brightness,
    } );
    return newUri;
  }, [currentObservation, observationPhotoUuid, realm, updateObservationKeys] );

  // Brightens the photo without changing its crop, for a cvOnly crop, whose
  // framing is only for computer vision.
  const brightenObservationPhoto = useCallback( async (
    displayed: { uri: string; size: { w: number; h: number } },
    framing: NormalizedCrop,
    brightness: number,
  ) => {
    const photo = currentObservation?.observationPhotos?.find(
      op => op.uuid === observationPhotoUuid,
    )?.photo;
    const existingCrop = Photo.savedNormalizedCrop( photo );
    const originalUri = photo?.cropOriginalLocalFilePath && existingCrop
      ? Photo.displayCropEditorSourcePhoto( photo )
      : null;
    const originalSize = originalUri
      ? await imageFileSize( originalUri ).catch( ( ) => null )
      : null;
    // The new file shows what the old one did, so the framing still fits it.
    // Saved first, so the photo is already framed when it's drawn.
    const saveFraming = ( newUri: string ) => {
      if ( imageUri ) saveAnimalCrop( imageUri, framing, { notForGrid: true } );
      saveAnimalCrop( newUri, framing, { notForGrid: true } );
    };
    // From the untouched original where there is one, so edits don't stack up
    // encodes. The slider started from the photo as it was already brightened.
    return originalUri && originalSize && existingCrop
      ? replaceObservationPhoto(
        { uri: originalUri, size: originalSize, existingOriginal: true },
        existingCrop,
        ( photo?.cropBrightness ?? 1 ) * brightness,
        saveFraming,
      )
      : replaceObservationPhoto(
        { ...displayed, existingOriginal: false },
        WHOLE_FRAME,
        brightness,
        saveFraming,
      );
  }, [currentObservation, imageUri, observationPhotoUuid, replaceObservationPhoto] );

  const handleConfirm = useCallback( (
    crop: NormalizedCrop,
    brightness: number,
    uploadSized: boolean,
  ) => {
    if ( !localImageUri || !imageUri || !imageSize ) {
      return Promise.resolve( );
    }

    const sourceUris = [localImageUri, displayImageUri];
    if ( cvOnly && applyBrightness && brightness !== 1 ) {
      return brightenObservationPhoto(
        { uri: localImageUri, size: imageSize },
        crop,
        brightness,
      ).then( newUri => {
        releaseCropSource( imageUri, sourceUris );
        finishOrAdvance( newUri ?? undefined );
      } ).catch( error => {
        logger.error( "Failed to brighten photo", error );
        Alert.alert( t( "Something-went-wrong" ) );
      } );
    }
    // Only reframes what computer vision scores; the photo itself is untouched.
    if ( cvOnly ) {
      saveAnimalCrop( imageUri, crop, { notForGrid: true } );
      releaseCropSource( imageUri, sourceUris );
      finishOrAdvance( );
      return Promise.resolve( );
    }

    // Cropping the file and copying the original take long enough to feel like
    // a stall after every checkmark tap in a bulk crop, and nothing on screen
    // needs the result, so advance right away and let the writes finish in the
    // background (deferred past pending interactions so they don't contend with
    // painting the next image). GroupPhotosContainer waits on the tracked jobs
    // before importing.
    if ( context === "groupPhotos" ) {
      const displayUri = imageUri;
      const sourceUri = localImageUri;
      const size = imageSize;
      const preload = preloadCache.get( imageUri );
      const groupedPhoto = findGroupedPhotoByDisplayUri( groupedPhotos, imageUri );
      trackGroupPhotoCrop( ( async ( ) => {
        await new Promise<void>( resolve => {
          InteractionManager.runAfterInteractions( ( ) => resolve( ) );
        } );
        // Cropping replaces the photo's uri in the store with the cropped
        // file's, which an import queue reading the store would otherwise
        // take for a photo it hasn't shown yet and come back to.
        await applyGroupPhotosCrop(
          crop,
          displayUri,
          sourceUri,
          size,
          markVisited,
          brightness,
        );
        // The detector learns from photos: one frame of a GIF isn't what its
        // crop was framed on
        if ( isAnimatedImageUri( sourceUri ) ) {
          releaseCropSource( displayUri, sourceUris );
          return;
        }
        // The import doesn't wait for this, only the source file does
        saveImportCrop( {
          photoKey: groupedPhoto?.originalDevicePhotoUri || displayUri,
          sourceUri,
          size,
          crop,
          startCrop: preload?.crop,
          detection: preload?.detection,
          uploadSized,
          session: sessionId,
          takenAt: Number( groupedPhoto?.image.timestamp ) || undefined,
        } ).finally( ( ) => releaseCropSource( displayUri, sourceUris ) );
      } )( ).catch( ( ) => {
        Alert.alert( t( "Something-went-wrong" ) );
      } ) );
      finishOrAdvance( );
      return Promise.resolve( );
    }

    return ( async ( ) => {
      const existingPhoto = currentObservation?.observationPhotos?.find(
        op => op.uuid === observationPhotoUuid,
      )?.photo;
      const newUri = await replaceObservationPhoto(
        { uri: localImageUri, size: imageSize, existingOriginal: true },
        crop,
        brightness,
      );
      const photoUrl = newUri && existingPhoto
        ? Photo.displayLocalOrRemoteOriginalPhoto( existingPhoto )
        : null;
      if ( photoUrl ) {
        // Relative to the uncropped original, so it would zoom the grid in on
        // a photo that's already cropped
        saveAnimalCrop( photoUrl, crop, { notForGrid: true } );
      }

      releaseCropSource( imageUri, sourceUris );
      finishOrAdvance( );
    } )( ).catch( ( ) => {
      Alert.alert( t( "Something-went-wrong" ) );
    } );
  }, [
    applyBrightness,
    brightenObservationPhoto,
    context,
    currentObservation,
    cvOnly,
    displayImageUri,
    finishOrAdvance,
    groupedPhotos,
    imageSize,
    imageUri,
    localImageUri,
    markVisited,
    observationPhotoUuid,
    replaceObservationPhoto,
    sessionId,
    t,
  ] );

  // Key the exposure slider's brightness label to the same identifier the
  // animal-crop log uses for this photo, so the two logs correlate.
  // A cvOnly crop keeps the uri it opened on, so replacing the photo's file
  // doesn't reset the slider while the editor closes.
  const brightnessLogKey = useMemo( ( ) => {
    if ( !cvOnly && context === "observationEdit" && observationPhotoUuid && currentObservation ) {
      const obsPhoto = currentObservation.observationPhotos?.find(
        op => op.uuid === observationPhotoUuid,
      );
      if ( obsPhoto?.photo ) {
        return Photo.displayLocalOrRemoteOriginalPhoto( obsPhoto.photo ) || imageUri || null;
      }
    }
    return imageUri || null;
  }, [context, currentObservation, cvOnly, imageUri, observationPhotoUuid] );

  // The brightness already in what the editor opened on, which the slider
  // starts from: the crop original it re-crops is unbrightened, while a cvOnly
  // crop opens on the photo with its brightness baked in. Null leaves it to
  // the brightness log.
  const initialBrightness = useMemo( ( ) => {
    if ( cvOnly ) {
      return applyBrightness
        ? 1
        : null;
    }
    if ( context !== "observationEdit" ) return null;
    return currentObservation?.observationPhotos?.find(
      op => op.uuid === observationPhotoUuid,
    )?.photo?.cropBrightness ?? null;
  }, [applyBrightness, context, currentObservation, cvOnly, observationPhotoUuid] );

  // Between photos of an import: the same black screen the cropper loads
  // behind, rather than a dead end offering a way back, while the next photo
  // is copied or the editor closes on the last one.
  if ( !imageUri && cropImport ) {
    return (
      <View className="flex-1 bg-black">
        <CropBackButton onPress={( ) => navigation.goBack( )} />
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.white} />
        </View>
      </View>
    );
  }

  if ( !imageUri ) {
    return (
      <ViewWrapper>
        <View className="p-4">
          <Button
            level="focus"
            onPress={( ) => navigation.goBack( )}
            text={t( "Go-back" )}
          />
        </View>
      </ViewWrapper>
    );
  }

  const activeInitialCrop = ( restoredCrop?.uri === imageUri
    ? restoredCrop.crop
    : null ) ?? savedInitialCrop ?? detectedCrop;

  if ( sourceFailed ) {
    return (
      <ViewWrapper>
        <View className="p-4">
          <Body2 className="mb-4">{t( "Could-not-open-this-photo-to-crop-it" )}</Body2>
          <Button
            level="focus"
            onPress={( ) => navigation.goBack( )}
            text={t( "Go-back" )}
          />
        </View>
      </ViewWrapper>
    );
  }

  if ( loadingSource || !localImageUri || !displayImageUri || !imageSize || !activeInitialCrop ) {
    return (
      <View className="flex-1 bg-black">
        <CropBackButton onPress={( ) => navigation.goBack( )} />
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.white} />
        </View>
      </View>
    );
  }

  return (
    <ImageCropView
      sourceUri={displayImageUri}
      imageWidth={imageSize.w}
      imageHeight={imageSize.h}
      initialCrop={activeInitialCrop}
      labels={labels}
      brightnessLogKey={brightnessLogKey}
      initialBrightness={initialBrightness}
      warmUris={warmUris}
      onDecoded={handleDecoded}
      onConfirm={handleConfirm}
      onCropChange={context === "groupPhotos"
        ? handleCropChange
        : undefined}
      onDelete={handleDelete}
      onBack={( ) => navigation.goBack( )}
    />
  );
};

export default ImageCropEditor;
