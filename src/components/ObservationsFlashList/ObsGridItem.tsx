import type { ApiTaxon } from "api/types";
import classNames from "classnames";
import {
  useExploreGridOverlays,
} from "components/Explore/hooks/useExploreDisplaySettings";
import FaveButton from "components/ObsDetails/FaveButton";
import {
  Body2, Body4, DateDisplay, DisplayTaxonName, INatIcon,
} from "components/SharedComponents";
import { View } from "components/styledComponents";
import i18n from "i18next";
import type { PropsWithChildren } from "react";
import React, { useMemo, useState } from "react";
import type { ViewStyle } from "react-native";
import type { Geoprivacy } from "realmModels/geoprivacy";
import Photo from "realmModels/Photo";
import type { RealmTaxon } from "realmModels/types";
import type { UserPojo } from "realmModels/User";
import { withGearNicknames } from "sharedHelpers/gearNicknames";
import { getTunable } from "sharedHelpers/tunableParams";
import useStore from "stores/useStore";
import colors from "styles/tailwindColors";

import ObsImagePreview from "./ObsImagePreview";
import type { ObsUploadStatusObservation } from "./ObsUploadStatus";
import ObsUploadStatus from "./ObsUploadStatus";
import SkippedUploadReason from "./SkippedUploadReason";
import useObsCameraInfo from "./useObsCameraInfo";
import type { ObservationMedia } from "./util";
import {
  observationHasSound,
  photoCountFromObservation,
  photoFromObservation,
  photosFromObservation,
  soundUriFromObservation,
} from "./util";

interface ObsGridItemObservation extends ObsUploadStatusObservation {
  geoprivacy?: Geoprivacy;
  id?: number;
  observed_on?: string | null;
  observed_on_string?: string | null;
  observed_time_zone?: string;
  place_guess?: string | null;
  private_place_guess?: string | null;
  taxon?: RealmTaxon | ApiTaxon | null;
  taxon_geoprivacy?: Geoprivacy;
  time_observed_at?: string;
  user?: { login?: string } | null;
  votes?: {
    user_id: number;
    vote_scope?: string | null;
  }[];
}

interface Props {
  currentUser: UserPojo | null;
  explore: boolean;
  height?: string;
  hideObsUploadStatus?: boolean;
  observation: ObsGridItemObservation & ObservationMedia;
  onUploadButtonPress: ( ) => void;
  style?: ViewStyle;
  queued: boolean;
  uploadProgress?: number;
  width?: string;
  testID?: string;
  squareCorners?: boolean;
}

// Below this detector confidence a grid photo is shown whole rather than
// framed on a subject the detector isn't sure of
const GRID_SUBJECT_MIN_CONFIDENCE = getTunable( "gridSubjectMinConfidence" );

const WhiteBody4 = (
  { className, children }: PropsWithChildren<{ className?: string }>,
) => (
  <Body4 className={classNames( "text-white", className )} numberOfLines={1}>
    {children}
  </Body4>
);

// Camera settings overlays, grouped into lines
const CAMERA_INFO_LINES = [
  ["camera", "lens"],
  ["focalLength", "aperture", "shutterSpeed", "iso", "focusDistance"],
] as const;

const ObsGridItem = ( {
  currentUser,
  explore,
  height = "h-[200px]",
  hideObsUploadStatus,
  observation,
  onUploadButtonPress,
  queued,
  style,
  uploadProgress,
  testID,
  width = "w-[200px]",
  squareCorners = false,
}: Props ) => {
  const isOwnObs = !!currentUser && observation?.user?.login === currentUser?.login;
  const { overlays: exploreOverlays } = useExploreGridOverlays( );
  const myObsOverlays = useStore( state => state.layout.myObsGridOverlays );
  const overlays = explore
    ? exploreOverlays
    : myObsOverlays;
  const showCommon = !overlays || overlays.commonName;
  const showScientific = !overlays || overlays.scientificName;
  const showCameraInfo = !!overlays && CAMERA_INFO_LINES.flat( ).some( key => overlays[key] );
  const gearNicknames = useStore( state => state.layout.gearNicknames );
  const cameraInfo = withGearNicknames(
    useObsCameraInfo( observation?.uuid, showCameraInfo ),
    gearNicknames,
  );
  const cameraInfoLines = cameraInfo
    ? CAMERA_INFO_LINES.map( keys => keys
      .filter( key => overlays?.[key] && cameraInfo[key] )
      .map( key => ( key === "iso"
        ? i18n.t( "ISO-value", { iso: cameraInfo.iso } )
        : cameraInfo[key] ) )
      .join( " · " ) ).filter( Boolean )
    : [];
  const showFaveButton = !!overlays?.faveButton && !!currentUser;
  const faves = observation?.votes?.filter( v => v?.vote_scope === null ) || [];
  const initiallyFaved = faves.some( v => v.user_id === currentUser?.id );
  // Fave state after toggling here, so the count updates without a refetch
  const [faved, setFaved] = useState( initiallyFaved );
  const faveCount = faves.length + Number( faved ) - Number( initiallyFaved );
  // Super-faves are only on this device and always also faves
  const superFaved = useStore( state => !!state.superFaves[observation?.uuid] ) && faved;
  const displayTaxonName = useMemo( ( ) => {
    if ( !showCommon && !showScientific ) return null;
    // Outside Explore, show one name per the user's preference
    const bothNames = !!overlays && showCommon && showScientific;
    return (
      <DisplayTaxonName
        bottomTextComponent={Body2}
        color="text-white"
        ellipsizeCommonName
        keyBase={observation?.uuid}
        layout="vertical"
        prefersCommonNames={overlays
          ? showCommon
          : currentUser?.prefers_common_names}
        scientificNameFirst={( !overlays || bothNames )
          && currentUser?.prefers_scientific_name_first}
        showOneNameOnly={!bothNames}
        taxon={observation?.taxon}
      />
    );
  }, [
    currentUser?.prefers_common_names,
    currentUser?.prefers_scientific_name_first,
    observation?.taxon,
    observation?.uuid,
    overlays,
    showCommon,
    showScientific,
  ] );

  const placeGuess = observation.private_place_guess || observation.place_guess;
  const photo = photoFromObservation( observation );
  // The photo count renders at the bottom-right unless the top-right is free
  // (Explore without the fave star), so reserve space to keep a long species
  // name from overlapping it.
  const photoCountTop = explore && !showFaveButton;
  const reservePhotoCountSpace = !photoCountTop
    && photoCountFromObservation( observation ) > 1;
  // Large rather than original: an original is up to 2048px and often over a
  // megabyte, which costs a slow decode on every disk-cache hit, and large is
  // what ObsDetails loads next. ObservationsFlashList prefetches the same size.
  const allPhotos = useMemo( ( ) => photosFromObservation( observation ).map(
    p => ( { uri: Photo.displayLocalOrRemoteLargePhoto( p ) } ),
  ), [observation] );

  return (
    <ObsImagePreview
      key={observation.uuid}
      // Other people's photos start framed on their detected subject, unless
      // the detector isn't confident, when they're shown whole. The user's own
      // start whole. A framing the user pinched to wins over both.
      autoDetectSubject={explore && !isOwnObs}
      minSubjectConfidence={GRID_SUBJECT_MIN_CONFIDENCE}
      zoomable
      // Whole until detection resolves, so a low-confidence photo doesn't
      // change framing when it does
      fitImage
      source={{
        uri: Photo.displayLocalOrRemoteLargePhoto( photo ),
      }}
      photos={allPhotos}
      width={squareCorners
        ? undefined
        : width}
      height={squareCorners
        ? undefined
        : height}
      style={style}
      obsPhotosCount={photoCountFromObservation( observation )}
      hasSound={observationHasSound( observation )}
      soundUri={soundUriFromObservation( observation )}
      isMultiplePhotosTop={photoCountTop}
      testID={testID || `MyObservations.obsGridItem.${observation.uuid}`}
      useShortGradient={!explore}
      iconicTaxonName={observation.taxon?.iconic_taxon_name}
      white
      squareCorners={squareCorners}
    >
      {showFaveButton && (
        <FaveButton
          observation={observation}
          currentUser={currentUser}
          afterToggleFave={setFaved}
        />
      )}
      <View
        // Use explicit per-side padding when reserving space for the photo
        // count: a `p-2` + `pr-10` combo doesn't reliably override padding-right
        // in NativeWind, which let long species names run under the count icon.
        className={`absolute bottom-0 left-0 right-0 items-start ${
          reservePhotoCountSpace
            ? "pt-2 pb-2 pl-2 pr-12"
            : "p-2"
        }`}
      >
        {!hideObsUploadStatus && (
          <ObsUploadStatus
            classNameMargin="mb-1"
            explore={explore}
            layout="horizontal"
            observation={observation}
            onPress={onUploadButtonPress}
            queued={queued}
            progress={uploadProgress}
            white
          />
        )}
        <SkippedUploadReason observation={observation} className="mb-1" />
        {displayTaxonName}
        {overlays?.location && !!placeGuess && (
          <WhiteBody4 className="mt-1">{placeGuess}</WhiteBody4>
        )}
        {overlays?.dateTime && (
          <DateDisplay
            dateString={observation.time_observed_at
              || observation.observed_on
              || observation.observed_on_string}
            classNameMargin="mt-1"
            geoprivacy={observation.geoprivacy}
            taxonGeoprivacy={observation.taxon_geoprivacy}
            timeZone={observation.observed_time_zone}
            belongsToCurrentUser={isOwnObs}
            literalTime={!observation.observed_time_zone}
            hideIcon
            hideTimeZone
            textComponent={WhiteBody4}
          />
        )}
        {overlays?.faveCount && (
          <View className="flex-row items-center mt-1">
            <INatIcon
              name="star"
              color={superFaved
                ? colors.yellow
                : colors.white}
              size={12}
            />
            <WhiteBody4 className="ml-1">{faveCount}</WhiteBody4>
          </View>
        )}
        {cameraInfoLines.map( line => (
          <WhiteBody4 key={line} className="mt-1">{line}</WhiteBody4>
        ) )}
      </View>
    </ObsImagePreview>
  );
};

export default ObsGridItem;
