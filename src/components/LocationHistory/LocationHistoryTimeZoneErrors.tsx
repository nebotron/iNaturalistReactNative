import { photoFromObservation } from "components/ObservationsFlashList/util";
import {
  ActivityIndicator,
  Body2,
  Button,
  CachedImage,
  Checkbox,
  List2,
} from "components/SharedComponents";
import { ScreenShell } from "components/SharedComponents/ViewWrapper";
import { View } from "components/styledComponents";
import type { TabStackScreenProps } from "navigation/types";
import { RealmContext } from "providers/contexts";
import React, { useEffect, useState } from "react";
import { Alert, FlatList, Pressable } from "react-native";
import Photo from "realmModels/Photo";
import type { RealmObservation } from "realmModels/types";
import { usableTrackedPointsQuery } from "sharedHelpers/interpolateTrackedLocation";
import { drainTrackedLocationFixes } from "sharedHelpers/locationHistoryTracker";
import { log } from "sharedHelpers/logger";
import type {
  TimeZoneLocationError,
  TimeZoneLocationErrors,
} from "sharedHelpers/timeZoneLocationErrors";
import findTimeZoneLocationErrors, {
  fixTimeZoneLocationErrors,
} from "sharedHelpers/timeZoneLocationErrors";
import { useTranslation } from "sharedHooks";
import { UPLOAD_PENDING } from "stores/createUploadObservationsSlice";
import useStore from "stores/useStore";

const logger = log.extend( "LocationHistoryTimeZoneErrors" );

const { useRealm } = RealmContext;

interface Row {
  uuid: string;
  date: string;
  photoUri: string | null;
  // Missing when the correct location is unknown
  error?: TimeZoneLocationError;
}

// Lists the observations whose tracked location was looked up in the wrong time
// zone, to correct the ones the user leaves checked.
const LocationHistoryTimeZoneErrors = (
  { navigation }: TabStackScreenProps<"LocationHistoryTimeZoneErrors">,
) => {
  const { t } = useTranslation( );
  const realm = useRealm( );
  const [found, setFound] = useState<TimeZoneLocationErrors | null>( null );
  const [uncheckedUuids, setUncheckedUuids] = useState<string[]>( [] );
  // How many are done, while fixing
  const [numFixed, setNumFixed] = useState<number | null>( null );
  const isFixing = numFixed !== null;

  useEffect( ( ) => {
    let isCurrent = true;
    const find = async ( ) => {
      await drainTrackedLocationFixes( realm );
      const result = await findTimeZoneLocationErrors(
        realm.objects<RealmObservation>( "Observation" ).filtered(
          "( _deleted_at == nil OR _pending_deletion == false OR _pending_deletion == nil ) "
          + "AND latitude != nil AND longitude != nil",
        ).sorted( "_created_at", true ),
        Array.from( usableTrackedPointsQuery( realm ).sorted( "recordedAt" ) ),
      );
      if ( isCurrent ) setFound( result );
    };
    find( ).catch( error => {
      logger.error( "Failed to look for time zone errors", error );
      if ( isCurrent ) navigation.goBack( );
    } );
    return ( ) => { isCurrent = false; };
  }, [navigation, realm] );

  const toRow = ( uuid: string, error?: TimeZoneLocationError ): Row => {
    const observation = realm.objectForPrimaryKey<RealmObservation>( "Observation", uuid );
    return {
      uuid,
      date: observation?.observed_on_string ?? observation?.observed_on ?? "",
      photoUri: observation
        ? Photo.displayLocalOrRemoteSquarePhoto( photoFromObservation( observation ) )
        : null,
      error,
    };
  };

  const selected = found?.errors.filter( ( { uuid } ) => !uncheckedUuids.includes( uuid ) ) ?? [];

  const handleFix = async ( ) => {
    setNumFixed( 0 );
    const fixed = await fixTimeZoneLocationErrors( realm, selected, setNumFixed );
    // Observations never uploaded wait for the user to upload them, as before
    const toUpload = fixed.filter( observation => observation._synced_at );
    if ( toUpload.length > 0 ) {
      const {
        addTotalToolbarIncrements,
        addToUploadQueue,
        setStartUploadObservations,
        uploadStatus,
      } = useStore.getState( );
      toUpload.forEach( addTotalToolbarIncrements );
      addToUploadQueue( toUpload.map( ( { uuid } ) => uuid ) );
      if ( uploadStatus === UPLOAD_PENDING ) setStartUploadObservations( );
    }
    Alert.alert( t( "X-Locations-Fixed", { count: fixed.length } ) );
    navigation.goBack( );
  };

  const handlePress = ( { uuid, date, error }: Row ) => {
    if ( !error ) {
      navigation.navigate( "ObsDetails", { uuid } );
      return;
    }
    navigation.navigate( "LocationHistoryDetailMap", {
      uuid,
      observationLat: error.from.latitude,
      observationLng: error.from.longitude,
      trackedLat: error.to.latitude,
      trackedLng: error.to.longitude,
      observationDate: date,
      distanceMeters: error.distanceMeters,
    } );
  };

  if ( !found ) {
    return (
      <ScreenShell>
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      </ScreenShell>
    );
  }

  const firstUnresolvedUuid = found.unresolvedUuids[0];

  const renderItem = ( { item: uuid }: { item: string } ) => {
    const row = toRow( uuid, found.errors.find( error => error.uuid === uuid ) );
    const { date, photoUri, error } = row;
    return (
      <>
        {uuid === firstUnresolvedUuid && (
          <Body2 className="p-4 border-b border-lightGray">
            {t( "Time-zone-unknown-explanation" )}
          </Body2>
        )}
        <View className="flex-row items-center p-3 border-b border-lightGray">
          {error && (
            <Checkbox
              accessibilityLabel={date}
              isChecked={!uncheckedUuids.includes( uuid )}
              onPress={( ) => setUncheckedUuids( uuids => ( uuids.includes( uuid )
                ? uuids.filter( unchecked => unchecked !== uuid )
                : [...uuids, uuid] ) )}
            />
          )}
          <Pressable
            accessibilityRole="button"
            className="flex-1 flex-row items-center"
            onPress={( ) => handlePress( row )}
            testID={`LocationHistoryTimeZoneErrors.row.${uuid}`}
          >
            {photoUri && (
              <CachedImage source={{ uri: photoUri }} className="w-16 h-16 rounded" />
            )}
            <View className="ml-3 flex-1">
              <Body2>{date}</Body2>
              {error && (
                <List2>
                  {t( "Moves-X-km", { distance: ( error.distanceMeters / 1000 ).toFixed( 2 ) } )}
                </List2>
              )}
            </View>
          </Pressable>
        </View>
      </>
    );
  };

  return (
    <ScreenShell>
      <FlatList
        data={[...found.errors.map( ( { uuid } ) => uuid ), ...found.unresolvedUuids]}
        keyExtractor={uuid => uuid}
        renderItem={renderItem}
        ListHeaderComponent={(
          <View className="p-4 border-b border-lightGray">
            {found.errors.length > 0
              ? (
                <>
                  <Body2 className="mb-3">{t( "Time-zone-errors-explanation" )}</Body2>
                  <Button
                    text={isFixing
                      ? t( "Fixed-X-of-Y", { count: numFixed, total: selected.length } )
                      : t( "Fix-X-Locations", { count: selected.length } )}
                    onPress={handleFix}
                    loading={isFixing}
                    disabled={isFixing || selected.length === 0}
                    level="focus"
                    testID="LocationHistoryTimeZoneErrors.fix"
                  />
                </>
              )
              : <Body2>{t( "No-time-zone-errors-found" )}</Body2>}
          </View>
        )}
      />
    </ScreenShell>
  );
};

export default LocationHistoryTimeZoneErrors;
