import { useNavigation } from "@react-navigation/native";
import { photoFromObservation } from "components/ObservationsFlashList/util";
import {
  Body2,
  Button,
  CachedImage,
  List2,
  SwitchRow,
} from "components/SharedComponents";
import { ScreenShell } from "components/SharedComponents/ViewWrapper";
import { View } from "components/styledComponents";
import type { TabStackScreenProps } from "navigation/types";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback, useEffect, useMemo, useState,
} from "react";
import { Alert, FlatList, Pressable } from "react-native";
import LocationHistoryPoint from "realmModels/LocationHistoryPoint";
import Observation from "realmModels/Observation";
import Photo from "realmModels/Photo";
import type { RealmObservation } from "realmModels/types";
import applyTrackedLocationToObservation from "sharedHelpers/applyTrackedLocationToPhotos";
import distanceInMeters from "sharedHelpers/geoDistance";
import type { TrackedPoint } from "sharedHelpers/interpolateTrackedLocation";
import {
  interpolateFromUsablePoints,
  usableTrackedPoints,
} from "sharedHelpers/interpolateTrackedLocation";
import {
  drainTrackedLocationFixes,
  startLocationHistoryTracking,
  stopLocationHistoryTracking,
  useLocationHistoryTrackingEnabled,
} from "sharedHelpers/locationHistoryTracker";
import observedAtMs from "sharedHelpers/observedAtMs";
import { useTranslation } from "sharedHooks";

const { useQuery, useRealm } = RealmContext;

// When an observation was made, to order the list by. The server's time is
// read where there is one: observedAtMs reads each photo's saved tags, too
// slow for every observation, so only rows on screen use it.
const sortMs = ( obs: RealmObservation ): number => {
  const serverMs = obs.time_observed_at && !obs.needs_sync
    ? Date.parse( obs.time_observed_at )
    : NaN;
  return Number.isNaN( serverMs )
    ? observedAtMs( obs )
    : serverMs;
};

const comparePhotoToTrack = (
  obs: RealmObservation,
  usablePoints: ArrayLike<TrackedPoint>,
) => {
  const trackedLocation = interpolateFromUsablePoints( usablePoints, observedAtMs( obs ) );
  const hasPhotoLocation = obs.latitude != null && obs.longitude != null;
  return {
    uuid: obs.uuid,
    observed_on: obs.observed_on_string ?? obs.observed_on ?? null,
    photoUri: Photo.displayLocalOrRemoteSquarePhoto( photoFromObservation( obs ) ),
    distanceMeters: trackedLocation && hasPhotoLocation
      ? distanceInMeters(
        obs.latitude,
        obs.longitude,
        trackedLocation.latitude,
        trackedLocation.longitude,
      )
      : null,
    hasPhotoLocation,
    hasTrackedLocation: !!trackedLocation,
    observationLat: obs.latitude,
    observationLng: obs.longitude,
    trackedLat: trackedLocation?.latitude,
    trackedLng: trackedLocation?.longitude,
  };
};

type PhotoComparison = ReturnType<typeof comparePhotoToTrack>;

const PhotoLocationRow = ( {
  obs, usablePoints, onPress, onPhotoPress,
}: {
  obs: RealmObservation;
  usablePoints: ArrayLike<TrackedPoint>;
  onPress: ( item: PhotoComparison ) => void;
  onPhotoPress: ( item: PhotoComparison ) => void;
} ) => {
  const { t } = useTranslation();

  const item = useMemo( ( ) => comparePhotoToTrack( obs, usablePoints ), [obs, usablePoints] );

  let statusText: string;
  if ( !item.hasPhotoLocation && !item.hasTrackedLocation ) {
    statusText = t( "Missing-photo-and-tracked-location" );
  } else if ( !item.hasPhotoLocation ) {
    statusText = t( "Missing-photo-location" );
  } else if ( !item.hasTrackedLocation ) {
    statusText = t( "No-tracked-location-nearby" );
  } else {
    statusText = t( "Meters-Away", { meters: Math.round( item.distanceMeters as number ) } );
  }

  return (
    <Pressable
      accessibilityRole="button"
      onPress={( ) => onPress( item )}
      disabled={!item.hasPhotoLocation}
    >
      <View className="flex-row items-center p-3 border-b border-lightGray">
        {item.photoUri && (
          <Pressable accessibilityRole="button" onPress={( ) => onPhotoPress( item )}>
            <CachedImage
              source={{ uri: item.photoUri }}
              className="w-16 h-16 rounded"
            />
          </Pressable>
        )}
        <View className="ml-3 flex-1">
          <Body2>{item.observed_on}</Body2>
          <List2>{statusText}</List2>
          <View className="flex-row items-center mt-1">
            <View
              className={`w-2.5 h-2.5 rounded-full mr-1.5 ${
                item.hasPhotoLocation
                  ? "bg-inatGreen"
                  : "bg-warningRed"
              }`}
            />
            <List2 className="mr-3">{t( "Photo-location" )}</List2>
            <View
              className={`w-2.5 h-2.5 rounded-full mr-1.5 ${
                item.hasTrackedLocation
                  ? "bg-blue"
                  : "bg-warningRed"
              }`}
            />
            <List2>{t( "Tracked-location" )}</List2>
          </View>
        </View>
      </View>
    </Pressable>
  );
};

const LocationHistory = ( ) => {
  const { t } = useTranslation();
  const realm = useRealm();
  const navigation = useNavigation<TabStackScreenProps<"LocationHistory">["navigation"]>();
  const [trackingEnabled] = useLocationHistoryTrackingEnabled();
  const [isApplyingLocation, setIsApplyingLocation] = useState( false );
  // Show the fixes still waiting for the tracker's drain timer
  useEffect( ( ) => { drainTrackedLocationFixes( ); }, [] );

  const historyPoints = useQuery( { type: LocationHistoryPoint }, [] );

  // Left in Realm: each lookup reads the ~15 points a binary search touches,
  // where copying them all out read every one (~17,000) on opening the screen
  const usablePoints = useQuery(
    {
      type: LocationHistoryPoint,
      query: points => usableTrackedPoints( points ).sorted( "recordedAt" ),
    },
    [],
  ) as unknown as ArrayLike<TrackedPoint>;

  const observations = useQuery(
    {
      type: Observation,
      query: obsList => obsList
        .filtered(
          "( _deleted_at == nil OR _pending_deletion == false OR _pending_deletion == nil ) "
          + "AND ( observed_on != nil OR observed_on_string != nil )",
        ),
    },
    [],
  ) as unknown as RealmObservation[];

  const observationsMissingLocation = useQuery(
    {
      type: Observation,
      query: obsList => obsList
        .filtered(
          "( _deleted_at == nil OR _pending_deletion == false OR _pending_deletion == nil ) "
          + "AND ( latitude == nil OR longitude == nil ) "
          + "AND ( observed_on != nil OR observed_on_string != nil )",
        ),
    },
    [],
  ) as unknown as RealmObservation[];

  const applicableObservations = useMemo(
    ( ) => observationsMissingLocation.filter(
      obs => !!interpolateFromUsablePoints( usablePoints, observedAtMs( obs ) ),
    ),
    [observationsMissingLocation, usablePoints],
  );

  const rows = useMemo(
    ( ) => observations
      .map( obs => ( { obs, uuid: obs.uuid, ms: sortMs( obs ) } ) )
      .sort( ( a, b ) => b.ms - a.ms ),
    [observations],
  );

  const handleToggleTracking = useCallback( async ( newValue: boolean ) => {
    if ( newValue ) {
      const result = await startLocationHistoryTracking();
      if ( !result.success ) {
        const description = t( "Enable-location-access-to-track-your-location-in-the-background" );
        const message = result.reason
          ? `${description}\n\n${result.reason}`
          : description;
        Alert.alert( t( "Location-Permission-Required" ), message );
      }
    } else {
      await stopLocationHistoryTracking();
    }
  }, [t] );

  const handleApplyLocation = useCallback( async ( ) => {
    setIsApplyingLocation( true );
    let appliedCount = 0;
    for ( const obs of applicableObservations ) {
      const trackedLocation = interpolateFromUsablePoints( usablePoints, observedAtMs( obs ) );
      if ( trackedLocation ) {
        // eslint-disable-next-line no-await-in-loop
        const applied = await applyTrackedLocationToObservation( realm, obs, {
          latitude: trackedLocation.latitude,
          longitude: trackedLocation.longitude,
          accuracy: trackedLocation.accuracy,
        } );
        if ( applied ) appliedCount += 1;
      }
    }
    setIsApplyingLocation( false );
    Alert.alert(
      t( "Location-Applied" ),
      t( "X-Photos-Updated-With-Tracked-Location", { count: appliedCount } ),
    );
  }, [applicableObservations, usablePoints, realm, t] );

  const handlePhotoLocationPress = useCallback( ( item: PhotoComparison ) => {
    if ( item.observationLat != null && item.observationLng != null ) {
      navigation.navigate( "LocationHistoryDetailMap", {
        uuid: item.uuid,
        observationLat: item.observationLat,
        observationLng: item.observationLng,
        trackedLat: item.trackedLat || item.observationLat,
        trackedLng: item.trackedLng || item.observationLng,
        observationDate: item.observed_on || "",
        distanceMeters: item.distanceMeters,
      } );
    }
  }, [navigation] );

  const handlePhotoPress = useCallback( ( item: PhotoComparison ) => {
    navigation.navigate( "ObsDetails", { uuid: item.uuid } );
  }, [navigation] );

  return (
    <ScreenShell>
      <FlatList
        data={rows}
        keyExtractor={item => item.uuid}
        renderItem={( { item: { obs } } ) => ( obs.isValid( )
          ? (
            <PhotoLocationRow
              obs={obs}
              usablePoints={usablePoints}
              onPress={handlePhotoLocationPress}
              onPhotoPress={handlePhotoPress}
            />
          )
          : null
        )}
        ListHeaderComponent={(
          <View className="p-4 border-b border-lightGray">
            <SwitchRow
              classNames="mb-3"
              label={t( "Track-location-in-the-background" )}
              onValueChange={handleToggleTracking}
              testID="LocationHistory.TrackingSwitch"
              value={!!trackingEnabled}
            />
            <Body2 className="text-darkGray mb-3">
              {t( "Location-history-explanation" )}
            </Body2>
            <List2 className="mb-3">
              {t( "X-Location-Points-Recorded", { count: historyPoints.length } )}
            </List2>
            {historyPoints.length > 0 && (
              <Button
                className="mb-3"
                text={t( "View-all-location-points" )}
                onPress={( ) => navigation.navigate( "LocationHistoryPointsMap" )}
                testID="LocationHistory.ViewPointsButton"
              />
            )}
            {applicableObservations.length > 0 && (
              <Button
                text={t(
                  "Apply-Tracked-Location-to-X-Photos",
                  { count: applicableObservations.length },
                )}
                onPress={handleApplyLocation}
                loading={isApplyingLocation}
                disabled={isApplyingLocation}
                level="focus"
                testID="LocationHistory.ApplyLocationButton"
              />
            )}
          </View>
        )}
        ListEmptyComponent={(
          <View className="p-4">
            <Body2>{t( "No-photos-with-location-data-yet" )}</Body2>
          </View>
        )}
      />
    </ScreenShell>
  );
};

export default LocationHistory;
