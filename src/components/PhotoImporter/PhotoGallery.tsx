import type { PhotoIdentifier } from "@react-native-camera-roll/camera-roll";
import {
  CameraRoll,
  iosRequestReadWriteGalleryPermission,
} from "@react-native-camera-roll/camera-roll";
import { useFocusEffect, useIsFocused } from "@react-navigation/native";
import DevicePhotoGrid from "components/PhotoImporter/DevicePhotoGrid";
import {
  buildGalleryResume,
  getAssetNodes,
  getAssetsChangedSince,
  getGalleryResumeClearCount,
  getLastGalleryResume,
  getPhotoLibraryChangeToken,
  setLastGalleryResume,
} from "components/PhotoImporter/helpers/galleryResume";
import type { PhotoGalleryListItem } from "components/PhotoImporter/helpers/photoGallerySections";
import buildSectionedGalleryItems from "components/PhotoImporter/helpers/photoGallerySections";
import {
  getDeviceUriFromNode,
  isPickerPreloadable,
  isStagedPhotoHidden,
  preloadNewestPickerPhotos,
} from "components/PhotoImporter/helpers/preloadNewestPickerPhotos";
import { isVideoNode } from "components/PhotoImporter/helpers/videoImportHelpers";
import PhotoGalleryImage from "components/PhotoImporter/PhotoGalleryImage";
import { Body2 } from "components/SharedComponents";
import INatIconButton from "components/SharedComponents/Buttons/INatIconButton";
import ImportProgressBanner from "components/SharedComponents/ImportProgressBanner";
import { View } from "components/styledComponents";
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
  InteractionManager,
  Platform,
} from "react-native";
import type Realm from "realm";
import type { RealmObservation } from "realmModels/types";
import { formatDateStringFromTimestamp } from "sharedHelpers/dateAndTime";
import {
  resolveDevicePhotoUriFromGroupedPhoto,
} from "sharedHelpers/deleteDevicePhotosDuringObservationPrep";
import {
  getDevicePhotoUrisFromObservation,
  getDevicePhotoUrisOnObservations,
  getPreviouslyUploadedDevicePhotoUrisSet,
  recordUploadedDevicePhotoUris,
} from "sharedHelpers/duplicateUploadedDevicePhotos";
import { normalizeDevicePhotoUri } from "sharedHelpers/getOriginalDevicePhotoUri";
import { noteCropRequested, promotePreloads } from "sharedHelpers/imageCropPreload";
import {
  fileExtension,
  summarizeTypes,
  totalMegabytes,
} from "sharedHelpers/importedFileTypes";
import { log } from "sharedHelpers/logger";
import {
  clearPhotoImportMarker,
  markPhotoImportStarted,
  updatePhotoImportProgress,
} from "sharedHelpers/photoImportMarker";
import watchForImportStall from "sharedHelpers/photoImportStall";
import { preloadPickerPhoto } from "sharedHelpers/pickerCropPreload";
import { requestQueuedDeletionAlbumSync } from "sharedHelpers/queuedDeletionAlbum";
import {
  addRemovedGroupPhotoUris,
  getRemovedGroupPhotoUris,
} from "sharedHelpers/removedGroupPhotoUris";
import {
  devicePhotoKey, isStagedPhotoScheduledForDeletion, listStagedPhotoNodes,
} from "sharedHelpers/usbStaging";
import { useGridLayout, useTranslation } from "sharedHooks";
import useUsbImportProgress from "stores/usbImportProgress";
import useStore from "stores/useStore";
import colors from "styles/tailwindColors";

type PhotoNode = PhotoIdentifier["node"];

interface Props {
  maxPhotos: number;
  onCancel: () => void;
  // onProgress reports how many of the selected items have finished importing
  // and how many of those failed, so the overlay can show real progress
  // instead of an open-ended spinner. An import that only hands the work off —
  // Group Photos copies its photos in the background, filling its grid in as
  // they land — says so, and owns the progress reporting from there.
  onDone: (
    selectedNodes: PhotoNode[],
    onProgress?: ( completed: number, failed: number ) => void
  ) => Promise<{ continuesInBackground?: boolean } | void>;
}

const { useRealm } = RealmContext;

const logger = log.extend( "PhotoGallery" );

const PAGE_SIZE = 60;
// While every photo loaded so far is hidden as saved, each page asks for
// twice as many as the last, up to this. Every page after the first makes
// iOS walk the library from the top to find its cursor, and pickers for
// people who save most of what they shoot read 19 pages of 96% hidden photos
// before showing anything (2.4-3.7 s, photo_gallery_slow_open, Nov 28-29).
const MAX_FILL_PAGE_SIZE = 960;

type GalleryInclude = NonNullable<Parameters<typeof CameraRoll.getPhotos>[0]["include"]>;

const GALLERY_INCLUDE: GalleryInclude = ["filename", "fileSize", "imageSize", "location"];

// How long files a USB import copies wait to be listed together
const STAGED_LIST_BATCH_MS = 1000;

// How long newly saved photos wait to be folded into the imported set
const IMPORTED_URIS_BATCH_MS = 300;

const getSelectionKey = ( node: PhotoNode ) => node.image.uri;

// The listing in `nodes`, with the nodes of `prev` for photos in both: a cell is
// drawn again only when its node changes, and each listing makes new ones
const keepListedNodes = ( prev: PhotoNode[], nodes: PhotoNode[] ) => {
  const prevByKey = new Map( prev.map( node => [getSelectionKey( node ), node] ) );
  const kept = nodes.map( node => {
    const listed = prevByKey.get( getSelectionKey( node ) );
    return listed?.timestamp === node.timestamp && listed.image.fileSize === node.image.fileSize
      ? listed
      : node;
  } );
  return kept.length === prev.length && kept.every( ( node, i ) => node === prev[i] )
    ? prev
    : kept;
};

const readImportedKeys = ( realm: Realm ) => new Set(
  [...getPreviouslyUploadedDevicePhotoUrisSet( realm )].map( devicePhotoKey ),
);

const readObservationKeys = ( realm: Realm ) => new Set(
  getDevicePhotoUrisOnObservations( realm ).map( devicePhotoKey ),
);

// The same set when it has them all already, so nothing renders again
const withKeys = ( prev: Set<string>, keys: string[] ) => (
  keys.every( key => prev.has( key ) )
    ? prev
    : new Set( [...prev, ...keys] )
);

// Keyed again only when the list changes: it holds tens of thousands of URIs,
// and this runs on every focus
let removedKeysFor: readonly string[] | null = null;
let removedKeys = new Set<string>( );
const readRemovedGroupPhotoUris = ( ) => {
  const uris = getRemovedGroupPhotoUris( );
  if ( uris !== removedKeysFor ) {
    removedKeys = new Set( uris.map( devicePhotoKey ) );
    removedKeysFor = uris;
  }
  return removedKeys;
};

const PhotoGallery = ( {
  maxPhotos,
  onCancel,
  onDone,
}: Props ) => {
  const { t } = useTranslation( );
  const realm = useRealm( );
  const {
    gridItemStyle,
    gridItemWidth,
    numColumns,
  } = useGridLayout( undefined, "threeUp" );

  const [libraryPhotos, setPhotos] = useState<PhotoNode[]>( [] );
  // Staged SD card photos, which live in the app rather than in Photos
  const [stagedPhotos, setStagedPhotos] = useState<PhotoNode[]>( [] );
  // Re-listed as a USB import copies each file, so groups appear as they fill
  const usbImportActive = useUsbImportProgress( state => state.active );
  // The first listing's cost, for the slow-open report: every open lists
  // the staged photos, saved ones included (844 on Dec 5, nearly all hidden)
  const stagedListRef = useRef<{ ms: number; count: number } | null>( null );
  // Files are listed in batches, and through a subscription rather than a render
  // for each: the grid was drawn again for every one of them (about 100 times, of
  // 486 components each, in a session that copied 124 files).
  useEffect( ( ) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let latestListing = 0;
    const list = ( ) => {
      if ( timer ) clearTimeout( timer );
      timer = null;
      latestListing += 1;
      const listing = latestListing;
      const startedAt = Date.now( );
      listStagedPhotoNodes( ).then( nodes => {
        stagedListRef.current ??= { ms: Date.now( ) - startedAt, count: nodes.length };
        // A slower, earlier listing would take back what a later one found
        if ( listing === latestListing ) {
          setStagedPhotos( prev => keepListedNodes( prev, nodes ) );
        }
      } ).catch( error => {
        logger.error( "Could not list staged SD card photos", error );
      } );
    };
    list( );
    const unsubscribe = useUsbImportProgress.subscribe( ( state, prev ) => {
      if ( state.active !== prev.active ) {
        list( );
      } else if ( state.saved !== prev.saved ) {
        timer ??= setTimeout( list, STAGED_LIST_BATCH_MS );
      }
    } );
    return ( ) => {
      unsubscribe( );
      if ( timer ) clearTimeout( timer );
    };
  }, [] );
  // The import copies newest first, so the group holding the file it copied
  // last is still filling. Staged names start with the time they were copied.
  const usbImportingKey = useMemo( ( ) => {
    if ( !usbImportActive || stagedPhotos.length === 0 ) return null;
    const copiedAt = ( node: PhotoNode ) => parseInt( node.image.filename ?? "", 10 ) || 0;
    const latest = stagedPhotos.reduce( ( a, b ) => ( copiedAt( b ) > copiedAt( a )
      ? b
      : a ) );
    return getSelectionKey( latest );
  }, [usbImportActive, stagedPhotos] );
  const [hasNextPage, setHasNextPage] = useState( true );
  const [loading, setLoading] = useState( true );
  // Merged newest first, which the sections assume. A staged photo older than
  // the last page loaded waits for that page, so it lands in the right place.
  const photos = useMemo( ( ) => {
    if ( stagedPhotos.length === 0 ) return libraryPhotos;
    const oldestLoaded = libraryPhotos[libraryPhotos.length - 1]?.timestamp ?? Infinity;
    const staged = stagedPhotos.filter( node => !hasNextPage || node.timestamp >= oldestLoaded );
    return [...libraryPhotos, ...staged].sort( ( a, b ) => b.timestamp - a.timestamp );
  }, [libraryPhotos, stagedPhotos, hasNextPage] );
  const photosRef = useRef( photos );
  useEffect( ( ) => {
    photosRef.current = photos;
  }, [photos] );
  const [endCursor, setEndCursor] = useState<string | undefined>( undefined );
  const [selectedUris, setSelectedUris] = useState<Set<string>>( new Set( ) );
  // Read up front, since a reopen checks its skipped photos against it
  const [importedUris, setImportedUris] = useState( ( ) => readImportedKeys( realm ) );
  // The ones on a saved observation, which is what hides a USB photo
  const [observationUris, setObservationUris] = useState( ( ) => readObservationKeys( realm ) );
  const [hideImported, setHideImported] = useState( true );
  // Photos queued for deletion from this screen; hidden unless showing all photos.
  const [deletedUris, setDeletedUris] = useState<Set<string>>( new Set( ) );
  const [importingCount, setImportingCount] = useState( 0 );
  const [importedCount, setImportedCount] = useState( 0 );
  const [failedCount, setFailedCount] = useState( 0 );
  const isFetchingRef = useRef( false );
  const pageSizeRef = useRef( PAGE_SIZE );
  const importingRef = useRef( false );
  // How long the picker took to show its first photo, and how many pages it
  // had to read to get there (see the slow-open report below).
  const openedAtRef = useRef( 0 );
  const pagesFetchedRef = useRef( 0 );
  const firstPageMsRef = useRef( 0 );
  // Where this open started reading (see galleryResume.ts): the change token
  // read before it read anything, the toTime every page then asks for, and
  // the unsaved photos the change history listed above it. resumeStatus says
  // which, for the slow-open report.
  const changeTokenRef = useRef<string | null>( null );
  const toTimeRef = useRef<number | undefined>( undefined );
  const newerNodesRef = useRef<PhotoNode[]>( [] );
  const resumeStatusRef = useRef( "none" );
  // clearGalleryResume calls when this open started
  const resumeClearCountRef = useRef( 0 );
  // How long the permission request and the change token took, each from
  // when it was asked for (startMs below covers both, and the JS thread
  // they waited behind, from opening)
  const openPhasesRef = useRef<{ permissionMs?: number; tokenMs?: number }>( {} );
  // When the change-history read started (from opening) and finished, when
  // the unsaved photos it listed were read, and how many of each
  // (changed -1: unreadable)
  const resumeTimingRef = useRef<{
    startMs?: number;
    historyMs?: number;
    changed?: number;
    nodesMs?: number;
    newer?: number;
  }>( {} );
  // Bumped when reading restarts from the top, so a page still in flight from
  // before is dropped
  const generationRef = useRef( 0 );
  const reportedOpenRef = useRef( false );
  // Photos the user removed from a Group Photos import previously (see
  // removedGroupPhotoUris.ts) — the device deletion may have silently failed
  // (iOS 26's PHPhotoLibrary confirmation bug), so they count as saved and are
  // hidden along with them unless the user taps Show all photos. Re-read on
  // focus, since Group Photos is opened on top of this screen.
  const [removedGroupPhotoUris, setRemovedGroupPhotoUris] = useState( readRemovedGroupPhotoUris );
  useFocusEffect( useCallback( ( ) => {
    setRemovedGroupPhotoUris( readRemovedGroupPhotoUris( ) );
    // Checked again for ones scheduled for deletion meanwhile
    setStagedPhotos( prev => ( prev.length > 0
      ? [...prev]
      : prev ) );
  }, [] ) );

  // Back from Group Photos, only what is still in the batch stays selected.
  // This screen stays mounted under it, so photos deleted there would
  // otherwise be imported again, hidden, along with the next selection.
  const handedOffRef = useRef( false );
  useFocusEffect( useCallback( ( ) => {
    if ( !handedOffRef.current ) return;
    handedOffRef.current = false;
    const batchKeys = new Set( useStore.getState( ).groupedPhotos
      .flatMap( group => group.photos || [] )
      .map( photo => resolveDevicePhotoUriFromGroupedPhoto( photo ) )
      .filter( ( uri ): uri is string => !!uri )
      .map( devicePhotoKey ) );
    const inBatch = new Set( photosRef.current.filter( node => {
      const uri = getDeviceUriFromNode( node );
      return !!uri && batchKeys.has( devicePhotoKey( uri ) );
    } ).map( getSelectionKey ) );
    setSelectedUris( prev => new Set( [...prev].filter( key => inBatch.has( key ) ) ) );
  }, [] ) );

  // Kept up to date while the screen is open rather than read once on mount:
  // an import saves its observations in the background after the user is
  // already back on My Observations (see GroupPhotosContainer), and an upload
  // indexes its photos later still, so photos can become "saved" with this
  // screen sitting open in the tab stack. Additions are folded in one change
  // at a time, since recomputing the whole set means walking every saved
  // observation.
  //
  // An import records its photos one at a time, so the additions are batched
  // for a moment: each new set re-renders the screen and re-derives the grid,
  // and that ran once per photo behind the crop editor.
  useEffect( ( ) => {
    let pending: string[] = [];
    let pendingOnObservations: string[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = ( ) => {
      flushTimer = null;
      const newUris = pending;
      const newOnObservations = pendingOnObservations;
      pending = [];
      pendingOnObservations = [];
      setImportedUris( prev => withKeys( prev, newUris ) );
      setObservationUris( prev => withKeys( prev, newOnObservations ) );
    };
    const addUris = ( uris: ( string | null )[], onObservations = false ) => {
      const newUris = uris.filter( ( uri ): uri is string => !!uri ).map( devicePhotoKey );
      if ( newUris.length === 0 ) return;
      pending.push( ...newUris );
      if ( onObservations ) pendingOnObservations.push( ...newUris );
      flushTimer ??= setTimeout( flush, IMPORTED_URIS_BATCH_MS );
    };

    const uploadedRecords = realm.objects( "UploadedDevicePhotoUri" );
    const observations = realm.objects<RealmObservation>( "Observation" );
    const uploadedListener: Realm.CollectionChangeCallback<
      Realm.Object
    > = ( collection, changes ) => {
      addUris( [...changes.insertions, ...changes.newModifications].map(
        index => normalizeDevicePhotoUri(
          ( collection[index] as unknown as { uri?: string } )?.uri,
        ),
      ) );
    };
    const observationListener: Realm.CollectionChangeCallback<
      RealmObservation
    > = ( collection, changes ) => {
      addUris( [...changes.insertions, ...changes.newModifications].flatMap(
        index => ( collection[index]
          ? getDevicePhotoUrisFromObservation( collection[index] )
          : [] ),
      ), true );
    };
    uploadedRecords.addListener( uploadedListener );
    observations.addListener( observationListener );
    return ( ) => {
      if ( flushTimer ) clearTimeout( flushTimer );
      uploadedRecords.removeListener( uploadedListener );
      observations.removeListener( observationListener );
    };
  }, [realm] );

  const loadPhotos = useCallback( async ( after?: string ) => {
    // A restart from the top goes ahead even with a page in flight; that
    // page is dropped when it lands
    if ( isFetchingRef.current && after ) {
      return;
    }
    isFetchingRef.current = true;
    if ( !after ) generationRef.current += 1;
    const generation = generationRef.current;
    if ( !after ) pageSizeRef.current = PAGE_SIZE;
    try {
      const result = await CameraRoll.getPhotos( {
        first: pageSizeRef.current,
        assetType: "All",
        after,
        toTime: toTimeRef.current,
        // "location" is PHAsset.location, which is where a location set by
        // hand in the Photos app lives — the photo file itself is never
        // rewritten, so that location is not in the EXIF we import.
        // Each included field is resolved per asset, so asking for one that is
        // never read costs a page of the grid for nothing.
        include: GALLERY_INCLUDE,
      } );
      if ( generation !== generationRef.current ) return;
      const nodes = result.edges.map( e => e.node );
      setPhotos( prev => {
        if ( !after ) {
          if ( newerNodesRef.current.length === 0 ) return nodes;
          // The two reads can share a second at their edges
          const newer = newerNodesRef.current;
          const seen = new Set( newer.map( getSelectionKey ) );
          return [...newer, ...nodes.filter( node => !seen.has( getSelectionKey( node ) ) )]
            .sort( ( a, b ) => b.timestamp - a.timestamp );
        }
        // CameraRoll's cursor-based pages overlap when the library changes
        // mid-pagination — which it does constantly here, since importing
        // deletes device photos and rewrites asset locations. A duplicated
        // node meant two concurrent copies racing to write the same
        // destination file on import, and both failing with the opaque
        // "PHPhotosErrorDomain error -1".
        const seen = new Set( prev.map( getSelectionKey ) );
        return [
          ...prev,
          ...nodes.filter( node => !seen.has( getSelectionKey( node ) ) ),
        ];
      } );
      setHasNextPage( result.page_info.has_next_page );
      setEndCursor( result.page_info.end_cursor );
      pagesFetchedRef.current += 1;
      if ( !after ) firstPageMsRef.current = Date.now( ) - openedAtRef.current;
    } catch ( error ) {
      if ( generation !== generationRef.current ) return;
      // Nothing changes after a failed page, so nothing would ever ask for
      // the next one: with more pages assumed, the auto-fill below would leave
      // the grid empty (or the newest-first sections withheld) for good. Treat
      // the library as ending here so what did load is shown.
      logger.error( "Could not load photos from the device library", error );
      setHasNextPage( false );
    } finally {
      if ( generation === generationRef.current ) {
        isFetchingRef.current = false;
        setLoading( false );
      }
    }
  }, [] );

  // Reads from the top, as every open did before resuming
  const loadFromTop = useCallback( ( ) => {
    toTimeRef.current = undefined;
    newerNodesRef.current = [];
    return loadPhotos( );
  }, [loadPhotos] );

  // Whether a photo's device key is hidden as saved; read through a ref by
  // the one-time start below
  const isHiddenKeyRef = useRef( ( _key: string ) => false );
  const hideImportedRef = useRef( hideImported );
  useEffect( ( ) => {
    isHiddenKeyRef.current = key => importedUris.has( key ) || removedGroupPhotoUris.has( key );
    hideImportedRef.current = hideImported;
  }, [importedUris, removedGroupPhotoUris, hideImported] );

  // Reads from the newest photo shown last time down, with the unsaved photos
  // added above it since (see galleryResume.ts), otherwise from the top
  const startLoading = useCallback( async ( ) => {
    resumeClearCountRef.current = getGalleryResumeClearCount( );
    // Before reading anything, so a change made while this open reads shows
    // up in the next open's history
    const tokenAskedAt = Date.now( );
    changeTokenRef.current = await getPhotoLibraryChangeToken( );
    openPhasesRef.current.tokenMs = Date.now( ) - tokenAskedAt;
    const resume = getLastGalleryResume( );
    if ( !resume || !changeTokenRef.current ) {
      loadFromTop( );
      return;
    }
    const startedAt = Date.now( );
    const since = ( ) => Date.now( ) - startedAt;
    // Permission and the change token
    resumeTimingRef.current.startMs = startedAt - openedAtRef.current;
    const { assets, reason } = await getAssetsChangedSince(
      resume.token,
      resume.resumeTimestamp,
    );
    resumeTimingRef.current.historyMs = since( );
    resumeTimingRef.current.changed = assets?.length ?? -1;
    if ( !assets ) {
      resumeStatusRef.current = reason ?? "unavailable";
      loadFromTop( );
      return;
    }
    // A library photo's ph:// URI is also its device key
    const unsaved = assets.filter( asset => !isHiddenKeyRef.current( asset.uri ) );
    try {
      newerNodesRef.current = await getAssetNodes( unsaved.map( asset => asset.uri ) );
    } catch ( error ) {
      logger.error( "Could not load the photos added since the last picker open", error );
      resumeStatusRef.current = "nodes_failed";
      loadFromTop( );
      return;
    }
    resumeTimingRef.current.nodesMs = since( );
    resumeTimingRef.current.newer = newerNodesRef.current.length;
    // Show all photos was turned on while this read, and needs them all
    if ( !hideImportedRef.current ) {
      resumeStatusRef.current = "showing_all";
      loadFromTop( );
      return;
    }
    resumeStatusRef.current = "used";
    // CameraRoll compares in whole seconds: creationDate <= floor(toTime).
    // Rounding up re-reads photos in the same second as the change history's,
    // which the merge drops, rather than missing any.
    toTimeRef.current = ( Math.floor( resume.resumeTimestamp ) + 1 ) * 1000;
    loadPhotos( );
  }, [loadFromTop, loadPhotos] );

  // Read through a ref so the permission request and first page run once per
  // mount. onCancel changes whenever the screen's params do (PhotoLibrary sets
  // them on every Done, and re-navigating here passes new ones), and each
  // change re-requested permission and replaced every loaded page with the
  // first one -- restarting a long auto-fill from scratch.
  const onCancelRef = useRef( onCancel );
  useEffect( ( ) => {
    onCancelRef.current = onCancel;
  }, [onCancel] );

  useEffect( ( ) => {
    openedAtRef.current = Date.now( );
    if ( Platform.OS === "ios" ) {
      iosRequestReadWriteGalleryPermission( ).then( status => {
        openPhasesRef.current.permissionMs = Date.now( ) - openedAtRef.current;
        if ( status === "granted" || status === "limited" ) {
          startLoading( );
        } else {
          // The screen closes itself here, which to the user is the picker
          // failing to open, so leave a trace of why.
          logger.info( `photo_gallery_permission_not_granted: ${status}` );
          onCancelRef.current( );
        }
      } ).catch( error => {
        logger.error( "Could not request photo library permission", error );
        loadFromTop( );
      } );
    } else {
      loadFromTop( );
    }
  }, [loadFromTop, startLoading] );

  // Show all photos needs the saved photos a resumed open skipped
  useEffect( ( ) => {
    if ( !hideImported && toTimeRef.current !== undefined ) {
      loadFromTop( );
    }
  }, [hideImported, loadFromTop] );

  const loadMore = useCallback( ( ) => {
    if ( hasNextPage && !isFetchingRef.current ) {
      loadPhotos( endCursor );
    }
  }, [hasNextPage, endCursor, loadPhotos] );

  const toggleSelection = useCallback( ( node: PhotoNode ) => {
    const key = getSelectionKey( node );
    setSelectedUris( prev => {
      const next = new Set( prev );
      if ( next.has( key ) ) {
        next.delete( key );
      } else if ( next.size < maxPhotos ) {
        next.add( key );
      }
      return next;
    } );
  }, [maxPhotos] );

  // Importing can take tens of seconds (an iCloud-offloaded asset retries the
  // download with backoff) and this screen stays up the whole time, so without
  // a guard every extra tap starts another import of the same assets. Those
  // concurrent imports then race on the same destination file, which fails
  // *every* copy with the opaque "PHPhotosErrorDomain error -1" — so nothing
  // imports at all and the check looks dead rather than merely slow.
  const handleDone = useCallback( async ( ) => {
    if ( importingRef.current ) {
      logger.info( "Done tapped while an import was already running; ignoring" );
      return;
    }
    const selected = photos.filter( node => selectedUris.has( getSelectionKey( node ) ) );
    noteCropRequested( );
    // The selected photos' prepares carry over to their imported copies, and
    // move ahead of the ones prepared in case they were picked.
    promotePreloads( selected.map( node => node.image.uri ) );
    importingRef.current = true;
    setImportingCount( selected.length );
    setImportedCount( 0 );
    setFailedCount( 0 );
    const startedAt = Date.now( );
    // What the import was actually handed. A stalled or slow import says
    // nothing about *which* files it was chewing on otherwise, and "all five
    // were HEIC" or "one was a 90MB video" is the first thing worth knowing.
    const fileTypes = summarizeTypes( selected.map( node => ( isVideoNode( node )
      ? "video"
      : fileExtension( node.image.filename ) ) ) );
    const megabytes = totalMegabytes( selected.map( node => node.image.fileSize ) );
    // An import the app never comes back from — see photoImportMarker.ts. The
    // marker is reported by the next launch, not here.
    markPhotoImportStarted( selected.length );
    // Three imports in the app log logged the tap above and no "settled" line
    // at all before the app was relaunched — the import wedged on one asset and
    // the log could only say that, not where or how far in. Report the progress
    // counts once no photo has landed for a while, so a wedge is
    // distinguishable from a slow iCloud download that is still advancing.
    // One line per stuck import, none on the happy path.
    let settledCount = 0;
    let failedSoFar = 0;
    let continuesInBackground = false;
    const stall = watchForImportStall( ( ) => {
      logger.errorWithExtra( "photo_import_stalled", {
        selected: selected.length,
        settled: settledCount,
        failed: failedSoFar,
        ms: Date.now( ) - startedAt,
        fileTypes,
        megabytes,
      } );
    } );
    try {
      const result = await onDone( selected, ( completed, failed ) => {
        settledCount = completed;
        stall.progressed( );
        failedSoFar = failed;
        updatePhotoImportProgress( completed, failed );
        setImportedCount( completed );
        setFailedCount( failed );
      } );
      continuesInBackground = !!result?.continuesInBackground;
      handedOffRef.current = continuesInBackground;
      // Only a slow import that did finish is logged: a local batch settles in
      // ~150ms, photo_import_stalled below covers a wedge, and an import the
      // process never returns from is reported by the next launch's marker.
      const ms = Date.now( ) - startedAt;
      if ( ms > 3000 && !continuesInBackground ) {
        logger.infoWithExtra( "photo_import_slow", {
          selected: selected.length,
          ms,
          fileTypes,
          megabytes,
        } );
      }
    } finally {
      // The import reached an end, however badly, so it is not one of the ones
      // that vanish with the process. An import still running in the
      // background owns its own marker and stall reporting.
      if ( !continuesInBackground ) {
        clearPhotoImportMarker( );
      }
      stall.stop( );
      importingRef.current = false;
      setImportingCount( 0 );
    }
  }, [photos, selectedUris, onDone] );

  // Record the selected photos as already saved without importing them, so the
  // hide saved photos button hides them from now on. Useful for photos the user has
  // already uploaded some other way, or never wants offered for import again.
  // Does nothing to photos off a USB drive, which stay selected: they're only
  // hidden once imported or scheduled for deletion, and this does neither.
  const markSelectedAsSaved = useCallback( ( ) => {
    const isStaged = ( node: PhotoNode ) => (
      isStagedPhotoScheduledForDeletion( node.image.uri ) !== null
    );
    const selected = photos.filter( node => selectedUris.has( getSelectionKey( node ) ) );
    const deviceUris = selected
      .filter( node => !isStaged( node ) )
      .map( getDeviceUriFromNode )
      .filter( ( uri ): uri is string => !!uri );
    recordUploadedDevicePhotoUris( realm, deviceUris );
    setImportedUris( prev => new Set( [...prev, ...deviceUris.map( devicePhotoKey )] ) );
    setSelectedUris( new Set( selected.filter( isStaged ).map( getSelectionKey ) ) );
  }, [photos, realm, selectedUris] );

  // Queue the selected photos for the imported album (see
  // removedGroupPhotoUris.ts) and hide them from the picker.
  const deleteSelected = useCallback( ( ) => {
    const deviceUris = photos
      .filter( node => selectedUris.has( getSelectionKey( node ) ) )
      .map( getDeviceUriFromNode )
      .filter( ( uri ): uri is string => !!uri );
    addRemovedGroupPhotoUris( deviceUris );
    requestQueuedDeletionAlbumSync( );
    setDeletedUris( prev => new Set( [...prev, ...deviceUris.map( devicePhotoKey )] ) );
    setSelectedUris( new Set( ) );
  }, [photos, selectedUris] );

  const isImported = useCallback( ( node: PhotoNode ): boolean => {
    const uri = getDeviceUriFromNode( node );
    if ( !uri ) {
      return false;
    }
    const stagedHidden = isStagedPhotoHidden( uri, observationUris, importedUris );
    if ( stagedHidden !== null ) return stagedHidden;
    const key = devicePhotoKey( uri );
    return importedUris.has( key ) || removedGroupPhotoUris.has( key );
  }, [importedUris, observationUris, removedGroupPhotoUris] );

  const hasHiddenPhotos = importedUris.size > 0
    || deletedUris.size > 0
    || removedGroupPhotoUris.size > 0;

  const visiblePhotos = useMemo(
    ( ) => photos.filter( node => {
      if ( !hideImported ) return true;
      const uri = getDeviceUriFromNode( node );
      return !( uri && deletedUris.has( devicePhotoKey( uri ) ) ) && !isImported( node );
    } ),
    [photos, hideImported, isImported, deletedUris],
  );

  // The photos this screen opens on are prepared for cropping by the same
  // path a USB import and a finished batch take (preloadNewestPickerPhotos),
  // usually long before it is opened; this catches anything newer since.
  useFocusEffect( useCallback( ( ) => {
    // After the screen has opened, which reads the same library and Realm
    const handle = InteractionManager.runAfterInteractions( ( ) => {
      preloadNewestPickerPhotos( realm );
    } );
    return ( ) => handle.cancel( );
  }, [realm] ) );
  // The newest selected photo is the one the cropper opens on after Done, so
  // it is prepared as soon as it is picked, wherever it is in the list.
  const isFocused = useIsFocused( );
  useEffect( ( ) => {
    if ( !isFocused || importingRef.current ) return;
    const newestSelected = visiblePhotos.find(
      node => selectedUris.has( getSelectionKey( node ) ) && isPickerPreloadable( node ),
    );
    if ( newestSelected ) {
      preloadPickerPhoto( newestSelected.image.uri, newestSelected.image.filename );
    }
  }, [isFocused, visiblePhotos, selectedUris] );

  const galleryItems = useMemo( ( ) => {
    // Every photo on a later page is at or before the oldest loaded so far
    const morePhotosFrom = hasNextPage
      ? libraryPhotos[libraryPhotos.length - 1]?.timestamp ?? Infinity
      : undefined;
    const items = buildSectionedGalleryItems( visiblePhotos, getSelectionKey, morePhotosFrom );
    if ( !usbImportingKey ) return items;
    const partial = items.find( item => item.type === "header"
      && item.nodes.some( node => getSelectionKey( node ) === usbImportingKey ) );
    if ( partial?.type !== "header" ) return items;
    const hidden = new Set( partial.nodes.map( getSelectionKey ) );
    return items.filter( item => item !== partial
      && !( item.type === "photo" && hidden.has( item.id ) ) );
  }, [visiblePhotos, hasNextPage, libraryPhotos, usbImportingKey] );

  // The last section is withheld while more pages remain, since it may
  // still grow or split further. If that leaves nothing to show, the list
  // is empty and onEndReached never fires, so keep fetching automatically
  // until a finalized section appears or there are no more photos.
  useEffect( ( ) => {
    if ( galleryItems.length > 0 ) {
      pageSizeRef.current = PAGE_SIZE;
    } else if ( !loading && hasNextPage && photos.length > 0 && !isFetchingRef.current ) {
      pageSizeRef.current = Math.min( pageSizeRef.current * 2, MAX_FILL_PAGE_SIZE );
      loadMore( );
    }
  }, [loading, hasNextPage, photos.length, galleryItems.length, loadMore] );
  // Pages of nothing but saved (hidden) photos are fetched one after another
  // before anything can be shown, and every page after the first makes iOS
  // walk the library from the top to find its cursor. For someone who saves
  // most of what they shoot that is a long wait on an empty grid, so show it
  // as loading rather than as a picker that never opened.
  const fillingFirstScreen = hasNextPage && galleryItems.length === 0;

  // The resume for the next open, from what is shown now (see
  // galleryResume.ts). Recorded once this open shows something, and again when
  // it closes, since importing the top photos moves the newest one shown down.
  // Whether a photo is saved, not whether Show all photos shows it, decides.
  const recordResumeRef = useRef( ( ) => { } );
  useEffect( ( ) => {
    recordResumeRef.current = ( ) => {
      if ( !reportedOpenRef.current ) return;
      // A photo was unhidden while this was open, maybe one it never loaded:
      // the resume was cleared for that, so the next open reads from the top
      if ( getGalleryResumeClearCount( ) !== resumeClearCountRef.current ) return;
      setLastGalleryResume( buildGalleryResume(
        changeTokenRef.current,
        libraryPhotos.map( node => {
          const uri = getDeviceUriFromNode( node );
          return {
            timestamp: node.timestamp,
            hidden: isImported( node ) || ( !!uri && deletedUris.has( devicePhotoKey( uri ) ) ),
          };
        } ),
      ) );
    };
  }, [libraryPhotos, isImported, deletedUris] );
  useEffect( ( ) => ( ) => recordResumeRef.current( ), [] );

  useEffect( ( ) => {
    if ( reportedOpenRef.current || loading || fillingFirstScreen ) return;
    reportedOpenRef.current = true;
    recordResumeRef.current( );
    const ms = Date.now( ) - openedAtRef.current;
    if ( ms > 2000 ) {
      logger.infoWithExtra( "photo_gallery_slow_open", {
        ms,
        // Permission and the first page; the rest is later pages and render
        firstPageMs: firstPageMsRef.current,
        ...openPhasesRef.current,
        // Listing the staged SD card photos, and how many there were
        stagedListMs: stagedListRef.current?.ms,
        stagedListed: stagedListRef.current?.count,
        resume: resumeStatusRef.current,
        ...resumeTimingRef.current,
        pages: pagesFetchedRef.current,
        loaded: photos.length,
        // Staged SD card photos merged in, which loaded counts but no page read
        staged: photos.length - libraryPhotos.length,
        hidden: photos.length - visiblePhotos.length,
      } );
    }
  }, [
    loading,
    fillingFirstScreen,
    photos.length,
    libraryPhotos,
    visiblePhotos,
  ] );

  const toggleSectionSelection = useCallback( ( nodes: PhotoNode[] ) => {
    setSelectedUris( prev => {
      const next = new Set( prev );
      const allSelected = nodes.every( node => next.has( getSelectionKey( node ) ) );
      if ( allSelected ) {
        nodes.forEach( node => next.delete( getSelectionKey( node ) ) );
      } else {
        for ( let i = 0; i < nodes.length; i += 1 ) {
          if ( next.size >= maxPhotos ) {
            break;
          }
          next.add( getSelectionKey( nodes[i] ) );
        }
      }
      return next;
    } );
  }, [maxPhotos] );

  const renderHeader = useCallback( ( item: PhotoGalleryListItem ) => {
    if ( item.type !== "header" ) return null;
    const allSelected = item.nodes.length > 0
      && item.nodes.every( node => selectedUris.has( getSelectionKey( node ) ) );
    return (
      <View className="px-3 py-1 flex-row items-center justify-between">
        <Body2>
          {`${
            formatDateStringFromTimestamp( item.timestamp ).replace( "T", " " )
          } (${item.nodes.length})`}
        </Body2>
        <INatIconButton
          icon="checkmark"
          onPress={( ) => toggleSectionSelection( item.nodes )}
          accessibilityLabel={allSelected
            ? t( "Deselect-all-photos" )
            : t( "Select-all-photos" )}
          size={18}
          color={allSelected
            ? colors.inatGreen
            : colors.darkGray}
          testID={`PhotoGallery.section.${item.id}`}
        />
      </View>
    );
  }, [selectedUris, toggleSectionSelection, t] );

  const renderPhoto = useCallback( ( item: PhotoGalleryListItem ) => {
    if ( item.type !== "photo" ) return null;
    const { node } = item;
    const key = getSelectionKey( node );
    return (
      <PhotoGalleryImage
        node={node}
        selectionKey={key}
        selected={selectedUris.has( key )}
        imported={isImported( node )}
        isVideo={isVideoNode( node )}
        cellWidth={gridItemWidth}
        gridItemStyle={gridItemStyle}
        onPress={toggleSelection}
      />
    );
  }, [
    selectedUris,
    isImported,
    toggleSelection,
    gridItemStyle,
    gridItemWidth,
  ] );

  // A new object each render made FlashList re-render every visible cell on
  // every render of this screen
  const gridExtraData = useMemo(
    ( ) => ( { selectedUris, importedUris } ),
    [selectedUris, importedUris],
  );

  const getPhotoUri = useCallback( ( item: PhotoGalleryListItem ) => ( item.type === "photo"
    ? item.node.image.uri
    : undefined ), [] );

  if ( loading ) {
    return (
      <View className="flex-1 justify-center items-center">
        <ActivityIndicator />
      </View>
    );
  }

  const selectedCount = selectedUris.size;
  const importing = importingCount > 0;

  return (
    <View className="flex-1">
      <View
        className="flex-row items-center px-2 py-1 gap-1"
      >
        <INatIconButton
          icon="close"
          onPress={onCancel}
          accessibilityLabel={t( "Cancel" )}
          size={22}
          color={colors.darkGray}
        />
        {hasHiddenPhotos && (
          <INatIconButton
            icon={hideImported
              ? "eye-off"
              : "eye"}
            onPress={( ) => setHideImported( prev => !prev )}
            accessibilityLabel={hideImported
              ? t( "Show-all-photos" )
              : t( "Hide-saved-photos" )}
            size={22}
            color={hideImported
              ? colors.darkGray
              : colors.inatGreen}
            testID="PhotoGallery.hideImported"
          />
        )}
        <View className="flex-1" />
        <INatIconButton
          icon="trash-outline"
          onPress={deleteSelected}
          accessibilityLabel={t( "Delete-selected-photos" )}
          disabled={selectedCount === 0 || importing}
          size={22}
          color={colors.darkGray}
          testID="PhotoGallery.delete"
        />
        <INatIconButton
          icon="checkmark-circle"
          onPress={markSelectedAsSaved}
          accessibilityLabel={t( "Mark-photos-as-already-saved" )}
          disabled={selectedCount === 0 || importing}
          size={22}
          color={colors.darkGray}
          testID="PhotoGallery.markAsSaved"
        />
        <INatIconButton
          icon="checkmark"
          onPress={handleDone}
          accessibilityLabel={t( "DONE" )}
          disabled={selectedCount === 0 || importing}
          size={22}
          color={colors.inatGreen}
          testID="PhotoGallery.done"
        />
      </View>
      <DevicePhotoGrid
        items={galleryItems}
        numColumns={numColumns}
        itemWidth={gridItemWidth}
        renderHeader={renderHeader}
        renderPhoto={renderPhoto}
        getPhotoUri={getPhotoUri}
        onEndReached={loadMore}
        extraData={gridExtraData}
      />
      {fillingFirstScreen && (
        <View
          className="absolute inset-0 justify-center items-center"
          pointerEvents="none"
          testID="PhotoGallery.fillingIndicator"
        >
          <ActivityIndicator />
        </View>
      )}
      {/* Swapping the small header check for an equally small spinner was too
          easy to miss on an import that runs for tens of seconds, which is the
          whole window in which the screen looks dead. Cover the grid instead,
          so the wait is unmistakable and taps can't land on the photos
          underneath. */}
      {importing && (
        <View
          className="absolute inset-0 justify-center items-center px-6 bg-black/60"
          testID="PhotoGallery.importingOverlay"
        >
          <ImportProgressBanner
            title={t( "Importing-X-photos", { count: importingCount } )}
            detail={t( "X-of-Y", { x: importedCount, y: importingCount } )}
            warning={failedCount > 0
              ? t( "x-failed", { count: failedCount } )
              : undefined}
            completed={importedCount}
            total={importingCount}
          />
        </View>
      )}
    </View>
  );
};

export default PhotoGallery;
