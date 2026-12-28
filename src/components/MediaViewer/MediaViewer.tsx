import {
  copyFile,
  TemporaryDirectoryPath,
  unlink,
} from "@dr.pogodin/react-native-fs";
import type { ExifTags } from "@lodev09/react-native-exify";
import * as Exify from "@lodev09/react-native-exify";
import type { SoundObservation } from "components/AudioId/audioIdModel";
import { WarningSheet } from "components/SharedComponents";
import { View } from "components/styledComponents";
import { format } from "date-fns";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated, Share, StatusBar, StyleSheet,
} from "react-native";
import type { ICarouselInstance } from "react-native-reanimated-carousel";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Photo from "realmModels/Photo";
import { BREAKPOINTS } from "sharedHelpers/breakpoint";
import { decodeRawToJpeg, isCameraRawUri } from "sharedHelpers/cameraRaw";
import convertToSRGBForSharing from "sharedHelpers/convertToSRGBForSharing";
import cropImageFile from "sharedHelpers/cropImageFile";
import downloadToFile from "sharedHelpers/downloadToFile";
import { copyLibraryOriginal, findObservationPhoto } from "sharedHelpers/findLibraryOriginal";
import type { CropRectangle } from "sharedHelpers/getCropRectangle";
import imageFileSize from "sharedHelpers/imageFileSize";
import logSharedPhoto from "sharedHelpers/logSharedPhoto";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import stripFilePrefix from "sharedHelpers/stripFilePrefix";
import { openExternalWebBrowser } from "sharedHelpers/util";
import useDeviceOrientation from "sharedHooks/useDeviceOrientation";
import useTranslation from "sharedHooks/useTranslation";

import AttributionButton from "./AttributionButton";
import useEditLocalPhoto from "./hooks/useEditLocalPhoto";
import type { MainMediaDisplayRef } from "./MainMediaDisplay";
import MainMediaDisplay from "./MainMediaDisplay";
import MediaSelector, { mediaSelectorHeight } from "./MediaSelector";
import MediaViewerHeader from "./MediaViewerHeader";
import OverlayIconButton from "./OverlayIconButton";
import PhotoCropper from "./PhotoCropper";

const { useRealm } = RealmContext;

// How long the controls take to fade out or in on a tap of the photo
const CHROME_FADE_MS = 200;

const styles = StyleSheet.create( {
  bottomOverlay: {
    bottom: 0, left: 0, position: "absolute", right: 0,
  },
  topOverlay: {
    left: 0, position: "absolute", right: 0, top: 0,
  },
} );

// A visible region at least this fraction of the photo on both sides is the
// whole photo; share the original untouched rather than re-encode it.
const FULL_FRAME = 0.995;

// A crop of a region that is itself a crop of the photo, in the photo's
// coordinates.
const cropWithin = ( outer: NormalizedCrop, inner?: NormalizedCrop ): NormalizedCrop => (
  inner
    ? {
      x: outer.x + inner.x * outer.w,
      y: outer.y + inner.y * outer.h,
      w: inner.w * outer.w,
      h: inner.h * outer.h,
    }
    : outer
);

// A prepared share file, and the crop that makes it the photo as uploaded:
// the library original is uncropped, so it carries the photo's saved crop.
interface SharePhotoFile {
  path: string;
  uploadCrop?: NormalizedCrop;
  // The library photo it is a copy of, if it isn't the uploaded copy
  libraryUri?: string | null;
}

// No limit on the size a raw is developed at for sharing
const FULL_SIZE = 99999;

// Unique per file, so an in-flight prep for a previous photo can't clobber
// one mid-write, which would produce a broken image iOS can't save.
const newShareFileBase = ( ) => (
  `${TemporaryDirectoryPath}/share_photo_${Date.now()}_${Math.random().toString( 36 ).slice( 2 )}`
);

// Cut the prepared share file down to the part of the photo visible on
// screen, at full resolution. Null when the whole photo is visible or the
// crop can't be made (e.g. Android, which has no native cropper), in which
// case the uncropped file is shared.
const cropShareFile = async (
  path: string,
  crop?: NormalizedCrop,
): Promise<string | null> => {
  if ( !crop || ( crop.w >= FULL_FRAME && crop.h >= FULL_FRAME ) ) return null;
  try {
    const size = await imageFileSize( `file://${path}` );
    if ( !size ) return null;
    const cropped = await cropImageFile(
      path,
      crop,
      size.w,
      size.h,
      TemporaryDirectoryPath,
      1,
      0,
    );
    return stripFilePrefix( cropped );
  } catch ( _e ) {
    return null;
  }
};

interface MediaToDelete {
  type: "sound" | "photo";
  uri: string;
}

interface PhotoItem {
  attribution?: string;
  id?: number;
  licenseCode?: string;
  localFilePath?: string;
  url?: string;
}

interface SoundItem {
  file_url: string;
  hidden: boolean;
}

export type MediaViewerHeaderRenderer = ( { onClose, photoCount, actions }: {
  onClose: ( ) => void;
  photoCount: number;
  // Buttons for the shown photo, for the header to place
  actions: React.ReactNode;
} ) => React.JSX.Element;

interface Props {
  autoPlaySound?: boolean; // automatically start playing a sound when it is visible
  autoDetectSubject?: boolean;
  editable?: boolean;
  deleting?: boolean;
  // Optional component to use as the header
  header?: MediaViewerHeaderRenderer;
  initialIndex?: number;
  latitude?: number | null;
  longitude?: number | null;
  onClose?: ( ) => void;
  onCropPhoto?: Function;
  onDeletePhoto?: ( uri: string ) => void;
  onDeleteSound?: ( uri: string ) => void;
  // Called with a photo's current URI and the path of its edited copy.
  onEditPhoto?: ( uri: string, newLocalFilePath: string ) => void;
  onReorderPhotos?: Function;
  photos?: PhotoItem[];
  sounds?: SoundItem[];
  // The observation the sounds are of, when it isn't the latitude, longitude
  // and timeObservedAt given
  soundObservation?: SoundObservation | null;
  timeObservedAt?: string | null;
  uri?: string | null;
}

const MediaViewer = ( {
  autoPlaySound,
  autoDetectSubject,
  editable,
  deleting,
  header,
  initialIndex,
  latitude,
  longitude,
  onClose = ( ) => undefined,
  onCropPhoto,
  onDeletePhoto,
  onDeleteSound,
  onEditPhoto,
  onReorderPhotos,
  photos = [],
  sounds = [],
  soundObservation,
  timeObservedAt,
  uri,
}: Props ) => {
  const insets = useSafeAreaInsets();
  const realm = useRealm( );
  const uris = useMemo( ( ) => ( [
    ...photos.map( photo => Photo.displayLocalOrRemoteSquarePhoto( photo ) ),
    ...sounds.map( sound => sound.file_url ),
  ] ), [photos, sounds] );

  const [selectedMediaIndex, setSelectedMediaIndex] = useState( ( ) => {
    if ( initialIndex != null && initialIndex >= 0 ) {
      return initialIndex;
    }
    const uriIndex = uris.indexOf( uri );
    return uriIndex <= 0
      ? 0
      : uriIndex;
  } );
  const { t } = useTranslation( );
  const [mediaToDelete, setMediaToDelete] = useState<MediaToDelete | null>( null );

  const horizontalScroll = useRef<ICarouselInstance>( null );
  const mainMediaDisplayRef = useRef<MainMediaDisplayRef>( null );

  const { screenWidth } = useDeviceOrientation( );
  const isLargeScreen = screenWidth > BREAKPOINTS.md;

  const scrollToIndex = useCallback( ( index: number ) => {
    // when a user taps an item in the carousel, the UI needs to automatically
    // scroll to the index of the item they selected
    setSelectedMediaIndex( index );
    horizontalScroll?.current?.scrollTo( { index, animated: true } );
  }, [setSelectedMediaIndex] );

  const handleReorderPhotos = useCallback( ( { data: newPhotoUris } ) => {
    if ( !onReorderPhotos ) {
      return;
    }

    const currentlySelectedUri = uris[selectedMediaIndex];
    onReorderPhotos( { data: newPhotoUris } );

    const newUris = [
      ...newPhotoUris,
      ...sounds.map( sound => sound.file_url ),
    ];
    const newIndex = newUris.indexOf( currentlySelectedUri );
    if ( newIndex >= 0 ) {
      setSelectedMediaIndex( newIndex );
      horizontalScroll?.current?.scrollTo( {
        index: newIndex,
        animated: true,
      } );
    }
  }, [
    onReorderPhotos,
    selectedMediaIndex,
    sounds,
    uris,
  ] );

  // If we've removed an item the selectedPhoto index might refer to a item
  // that no longer exists, so change it to the previous one
  useEffect( ( ) => {
    if ( selectedMediaIndex >= uris.length ) {
      const newIndex = Math.max( 0, selectedMediaIndex - 1 );
      setSelectedMediaIndex( newIndex );
      if ( uris.length > 0 ) {
        horizontalScroll?.current?.scrollTo( {
          index: newIndex,
          animated: false,
        } );
      }
    }
  }, [selectedMediaIndex, setSelectedMediaIndex, uris.length] );

  const confirmDelete = useCallback( ( ) => {
    if ( mediaToDelete?.type === "photo" && onDeletePhoto ) {
      onDeletePhoto( mediaToDelete.uri );
    } else if ( mediaToDelete?.type === "sound" && onDeleteSound ) {
      onDeleteSound( mediaToDelete.uri );
    }
    setMediaToDelete( null );
  }, [
    onDeletePhoto,
    onDeleteSound,
    mediaToDelete?.type,
    mediaToDelete?.uri,
    setMediaToDelete,
  ] );

  const applyPhotoEdit = useEditLocalPhoto( onEditPhoto );

  const rotatePhoto = useCallback(
    // A quarter turn counterclockwise, matching the rotate icon
    ( localFilePath: string ) => applyPhotoEdit( localFilePath, { rotation: 270 } ),
    [applyPhotoEdit],
  );

  // The photo being cropped, which replaces the carousel while set
  const [localFilePathToCrop, setLocalFilePathToCrop] = useState<string | null>( null );
  const [savingCrop, setSavingCrop] = useState( false );
  const uriToCrop = Photo.getLocalPhotoUri( localFilePathToCrop || undefined );
  const closeCropper = useCallback( ( ) => setLocalFilePathToCrop( null ), [] );
  const cropPhoto = useCallback( async ( cropRectangle: CropRectangle ) => {
    if ( !localFilePathToCrop ) return;
    setSavingCrop( true );
    await applyPhotoEdit( localFilePathToCrop, { rotation: 0, cropRectangle } );
    setSavingCrop( false );
    setLocalFilePathToCrop( null );
  }, [applyPhotoEdit, localFilePathToCrop] );

  // A metadata-embedded temp copy of the photo as displayed, i.e. as uploaded.
  const copyDisplayedPhoto = useCallback( async ( photoUri: string ): Promise<string> => {
    const tempPath = `${newShareFileBase( )}.jpg`;
    // Get a local file we can annotate and share
    if ( photoUri.startsWith( "file://" ) ) {
      await copyFile( stripFilePrefix( photoUri ), tempPath );
    } else {
      await downloadToFile( { fromUrl: photoUri, toFile: tempPath } );
    }

    // Embed location and time metadata
    const exifToWrite: ExifTags = {};
    if ( latitude != null && longitude != null ) {
      exifToWrite.GPSLatitude = latitude;
      exifToWrite.GPSLongitude = longitude;
    }
    if ( timeObservedAt ) {
      exifToWrite.DateTimeOriginal = format(
        new Date( timeObservedAt ),
        "yyyy:MM:dd HH:mm:ss",
      );
    }
    if ( Object.keys( exifToWrite ).length > 0 ) {
      try {
        await Exify.write( `file://${tempPath}`, exifToWrite );
      } catch ( _e ) {
        // Continue sharing even if EXIF write fails
      }
    }
    return tempPath;
  }, [latitude, longitude, timeObservedAt] );

  // Build a local copy of a photo we can hand to the share sheet. This is the
  // slow part (copy/download + EXIF write), so it runs ahead of time (see the
  // pre-warm effect below) rather than blocking the share button.
  const buildSharePhoto = useCallback( async ( photoUri: string ): Promise<SharePhotoFile> => {
    // Share the untouched original from the device library when there is one,
    // rather than iNaturalist's resized, metadata-stripped copy. Looked up
    // before any await, while the Realm objects are valid.
    const photo = photos.find(
      item => Photo.displayLocalOrRemoteOriginalPhoto( item ) === photoUri,
    );
    const found = photo
      ? findObservationPhoto( realm, {
        uri: Photo.getLocalPhotoUri( photo.localFilePath ),
        url: photo.url,
      } )
      : null;
    if ( found ) {
      // The observation photo is cropped to the saved crop, the original isn't.
      const uploadCrop = Photo.savedNormalizedCrop( found.obsPhoto.photo ) ?? undefined;
      const original = await copyLibraryOriginal( found.library, newShareFileBase( ) );
      if ( original ) {
        return { path: original, uploadCrop, libraryUri: found.library.deviceUri };
      }
    }

    return { path: await copyDisplayedPhoto( photoUri ) };
  }, [copyDisplayedPhoto, photos, realm] );

  // Cache of the in-flight/prepared share file for a single photo uri so the
  // share button can present the sheet without waiting on file work.
  const sharePrepRef = useRef<{ uri: string; promise: Promise<SharePhotoFile> } | null>( null );

  const prepareSharePhoto = useCallback( ( photoUri: string ): Promise<SharePhotoFile> => {
    if ( sharePrepRef.current?.uri === photoUri ) {
      return sharePrepRef.current.promise;
    }
    const previous = sharePrepRef.current;
    const promise = buildSharePhoto( photoUri );
    sharePrepRef.current = { uri: photoUri, promise };
    // Clean up the previously prepared temp file once it has finished writing.
    if ( previous ) {
      previous.promise
        .then( ( { path } ) => unlink( path ).catch( ( ) => undefined ) )
        .catch( ( ) => undefined );
    }
    return promise;
  }, [buildSharePhoto] );

  // Pre-warm the shareable copy of the currently displayed photo so tapping
  // the share button can present the share sheet immediately, instead of
  // after the copy/EXIF work finishes. Key off the same uri MainMediaDisplay
  // passes to onSharePhoto so the tap hits the cache rather than rebuilding.
  const currentPhoto = selectedMediaIndex < photos.length
    ? photos[selectedMediaIndex]
    : null;
  const currentShareUri = currentPhoto
    ? Photo.displayLocalOrRemoteOriginalPhoto( currentPhoto )
    : null;
  useEffect( ( ) => {
    if ( !currentShareUri ) return;
    prepareSharePhoto( currentShareUri ).catch( ( ) => undefined );
  }, [currentShareUri, prepareSharePhoto] );

  const handleSharePhoto = useCallback( async ( photoUri: string, crop?: NormalizedCrop ) => {
    let developedPath: string | null = null;
    let convertedPath: string | null = null;
    let croppedPath: string | null = null;
    try {
      const prepared = await prepareSharePhoto( photoUri );
      let { path: tempPath, uploadCrop } = prepared;
      // Few apps can develop a camera raw, and those that try get its colours
      // wrong, so share a JPEG of it. Made here rather than ahead of time:
      // developing every raw the user swipes past would waste battery.
      if ( isCameraRawUri( tempPath ) ) {
        developedPath = await decodeRawToJpeg(
          tempPath,
          FULL_SIZE,
          `${newShareFileBase( )}.jpg`,
          { sRGB: true },
        );
        if ( !developedPath ) {
          developedPath = await copyDisplayedPhoto( photoUri );
          // Already cropped
          uploadCrop = undefined;
        }
        tempPath = developedPath;
      }
      convertedPath = await convertToSRGBForSharing( tempPath, `${newShareFileBase( )}.jpg` );
      tempPath = convertedPath ?? tempPath;
      // The on-screen crop is of the photo as displayed, i.e. as uploaded.
      croppedPath = await cropShareFile(
        tempPath,
        uploadCrop
          ? cropWithin( uploadCrop, crop )
          : crop,
      );
      logSharedPhoto( {
        libraryUri: prepared.libraryUri,
        sourcePath: prepared.path,
        sentPath: croppedPath ?? tempPath,
        developed: !!developedPath,
        converted: !!convertedPath,
        cropped: !!croppedPath,
      } );
      // Await so a share failure (e.g. Save Image failing) is actually
      // caught here instead of becoming an unhandled rejection.
      await Share.share( { url: `file://${croppedPath ?? tempPath}` } );
    } catch ( _e ) {
      // Nothing to share if the file could not be prepared or shared
    } finally {
      if ( developedPath ) unlink( developedPath ).catch( ( ) => undefined );
      if ( convertedPath ) unlink( convertedPath ).catch( ( ) => undefined );
      if ( croppedPath ) unlink( croppedPath ).catch( ( ) => undefined );
    }
  }, [copyDisplayedPhoto, prepareSharePhoto] );

  // Like Photos, a tap on the photo hides everything drawn over it (header,
  // thumbnails and photo buttons) and another brings it back. The status bar
  // hides and returns with them, so the clock and battery never sit on a
  // photo shown on its own.
  const [chromeVisible, setChromeVisible] = useState( true );
  // A sound has no photo to tap and its controls are its content, so they
  // always show on one.
  const showingSound = selectedMediaIndex >= photos.length;
  const chromeShown = chromeVisible || showingSound;
  const toggleChrome = useCallback( ( ) => setChromeVisible( !chromeShown ), [chromeShown] );
  const [chromeOpacity] = useState( ( ) => new Animated.Value( 1 ) );
  useEffect( ( ) => {
    Animated.timing( chromeOpacity, {
      toValue: chromeShown
        ? 1
        : 0,
      duration: CHROME_FADE_MS,
      useNativeDriver: true,
    } ).start( );
  }, [chromeOpacity, chromeShown] );
  const chromePointerEvents = chromeShown
    ? "box-none"
    : "none";

  // Copyright, open in browser and share for the shown photo, in the header
  // row. Editable viewers put their own controls on the photo instead.
  const actions = !editable && currentPhoto && currentShareUri && !uriToCrop
    ? (
      <View className="flex-row items-center">
        { !!currentPhoto.attribution && (
          <AttributionButton
            licenseCode={currentPhoto.licenseCode}
            attribution={currentPhoto.attribution}
            overlay
          />
        ) }
        { !!currentPhoto.id && (
          <OverlayIconButton
            onPress={( ) => openExternalWebBrowser(
              `https://www.inaturalist.org/photos/${currentPhoto.id}`,
            )}
            icon="open-in-new"
            accessibilityLabel={t( "View-in-browser" )}
          />
        ) }
        <OverlayIconButton
          onPress={( ) => handleSharePhoto(
            currentShareUri,
            mainMediaDisplayRef.current?.readVisibleCrop( currentShareUri ),
          )}
          icon="share"
          accessibilityLabel={t( "Share" )}
          testID="MediaViewer.shareButton"
        />
      </View>
    )
    : null;

  const renderedHeader = header
    ? header( { onClose, photoCount: uris.length, actions } )
    : <MediaViewerHeader onClose={onClose} actions={actions} />;
  const showSelector = uris.length > 1;
  // The photo buttons sit just above the thumbnails drawn over the photo
  const photoControlsBottom = insets.bottom + ( showSelector
    ? mediaSelectorHeight( isLargeScreen )
    : 0 );

  return (
    <View
      className="flex-1 bg-black"
      testID="MediaViewer"
    >
      <StatusBar
        barStyle="light-content"
        hidden={!uriToCrop && !chromeShown}
        showHideTransition="fade"
      />
      {/* The viewer stays mounted under the cropper, so closing the cropper
          returns to the same photo, thumbnail scroll and zoom as before */}
      <View
        className="flex-1"
        accessibilityElementsHidden={!!uriToCrop}
        importantForAccessibility={uriToCrop
          ? "no-hide-descendants"
          : "auto"}
        pointerEvents={uriToCrop
          ? "none"
          : "auto"}
      >
        {/* The photo fills the whole screen, under the status bar, the
            Dynamic Island and the home indicator, with the controls
            drawn over it */}
        <MainMediaDisplay
          autoPlaySound={autoPlaySound}
          autoDetectSubject={autoDetectSubject}
          controlsBottom={photoControlsBottom}
          controlsOpacity={chromeOpacity}
          controlsVisible={chromeShown}
          displayRef={mainMediaDisplayRef}
          editable={editable}
          photos={photos}
          sounds={sounds}
          soundObservation={soundObservation
            ?? { latitude, longitude, time_observed_at: timeObservedAt }}
          onClose={onClose}
          onTapPhoto={toggleChrome}
          selectedMediaIndex={selectedMediaIndex}
          horizontalScroll={horizontalScroll}
          setSelectedMediaIndex={setSelectedMediaIndex}
          onCropPhoto={onCropPhoto}
          onDeletePhoto={photoUri => setMediaToDelete( { type: "photo", uri: photoUri } )}
          onDeleteSound={soundUri => setMediaToDelete( { type: "sound", uri: soundUri } )}
          onSharePhoto={handleSharePhoto}
          onCropLocalPhoto={onEditPhoto
            ? setLocalFilePathToCrop
            : undefined}
          onRotatePhoto={onEditPhoto
            ? rotatePhoto
            : undefined}
        />
        <Animated.View
          style={[styles.topOverlay, { paddingTop: insets.top, opacity: chromeOpacity }]}
          pointerEvents={chromePointerEvents}
        >
          {renderedHeader}
        </Animated.View>
        {showSelector && (
          <Animated.View
            style={[
              styles.bottomOverlay,
              { paddingBottom: insets.bottom, opacity: chromeOpacity },
            ]}
            pointerEvents={chromePointerEvents}
          >
            <MediaSelector
              editable={editable}
              photos={photos}
              sounds={sounds}
              scrollToIndex={scrollToIndex}
              onReorderPhotos={handleReorderPhotos}
              isLargeScreen={isLargeScreen}
              selectedMediaIndex={selectedMediaIndex}
            />
          </Animated.View>
        )}
      </View>
      {uriToCrop && (
        <View
          className="bg-black"
          style={[
            StyleSheet.absoluteFill,
            { paddingTop: insets.top, paddingBottom: insets.bottom },
          ]}
        >
          {renderedHeader}
          <PhotoCropper
            uri={uriToCrop}
            saving={savingCrop}
            onCancel={closeCropper}
            onCrop={cropPhoto}
          />
        </View>
      )}
      {( mediaToDelete || deleting ) && (
        <WarningSheet
          onPressClose={( ) => setMediaToDelete( null )}
          loading={deleting}
          confirm={confirmDelete}
          headerText={t( "DISCARD-MEDIA--question" )}
          buttonText={t( "DISCARD" )}
          secondButtonText={t( "CANCEL" )}
          handleSecondButtonPress={( ) => setMediaToDelete( null )}
          insideModal
          testID="MediaViewer.DiscardMediaWarningSheet"
        />
      )}
    </View>
  );
};

export default MediaViewer;
