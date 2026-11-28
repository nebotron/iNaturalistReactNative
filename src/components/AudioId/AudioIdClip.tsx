import { CachesDirectoryPath } from "@dr.pogodin/react-native-fs";
import { useNavigation, useRoute } from "@react-navigation/native";
import ObsListItem from "components/ObservationsFlashList/ObsListItem";
import {
  Body1, Body3, Button, List2, Map,
} from "components/SharedComponents";
import LocationIndicator from "components/SharedComponents/Map/LocationIndicator";
import { Pressable, ScrollView, View } from "components/styledComponents";
import { RealmContext } from "providers/contexts";
import React, { useEffect, useMemo, useState } from "react";
import LocationHistoryPoint from "realmModels/LocationHistoryPoint";
import Observation from "realmModels/Observation";
import ObservationSound from "realmModels/ObservationSound";
import { formatISONoTimezone, formatISOTimestamp } from "sharedHelpers/dateAndTime";
import {
  filterUsableTrackedPoints,
  interpolateFromUsablePoints,
  MAX_MATCH_GAP_MS,
} from "sharedHelpers/interpolateTrackedLocation";
import { drainTrackedLocationFixes } from "sharedHelpers/locationHistoryTracker";
import { useCurrentUser, useTranslation } from "sharedHooks";
import useStore from "stores/useStore";
import * as uuid from "uuid";

import useAudioIdHistory from "./audioIdHistory";
import { AudioBirdId, scoreTrim } from "./audioIdSession";
import ClipTrimmer, { useClipSpan } from "./ClipTrimmer";
import useCommonName from "./useCommonName";
import { clipTaxonId, NEARBY_MS, obsTime } from "./useEligibleClips";

const { useQuery } = RealmContext;

const formatDelta = ( ms: number ) => `${ms < 0
  ? "-"
  : "+"}${Math.round( Math.abs( ms ) / 1000 )}s`;

// One Audio ID clip: trim it and make it an observation.
const AudioIdClip = ( ) => {
  const { t } = useTranslation( );
  const navigation = useNavigation( );
  const { params } = useRoute( );
  const { id } = params as { id: string };
  const clip = useAudioIdHistory( state => state.clips[id] );
  const commonName = useCommonName( clip?.sp );
  const updateClip = useAudioIdHistory( state => state.updateClip );
  const deleteClip = useAudioIdHistory( state => state.deleteClip );
  const setObservations = useStore( state => state.setObservations );
  const prepareObsEdit = useStore( state => state.prepareObsEdit );
  const updateObservations = useStore( state => state.updateObservations );
  const currentUser = useCurrentUser( );
  const [error, setError] = useState<string | null>( null );
  const { span, trim, setTrim } = useClipSpan(
    id,
    clip?.time,
    clip?.call,
    clip?.duration,
    clip?.trim,
  );
  const time = clip?.time ?? 0;
  // The score for the trim as it stands, which is what Identify will give the
  // species: the trimmed audio is the observation's sound. Until it's back,
  // the call's score, or the live session's.
  const [trimScore, setTrimScore] = useState<{ key: string; score: number | null } | null>( null );
  const clipSp = clip?.manual
    ? undefined
    : clip?.sp;
  const spanPath = span?.path;
  const [trimFrom, trimTo] = trim;
  const trimKey = `${spanPath}:${trimFrom}:${trimTo}`;
  useEffect( ( ) => {
    let current = true;
    // After a pause, so dragging a handle doesn't score every step
    const timer = setTimeout( ( ) => {
      if ( !spanPath || !clipSp || trimTo <= trimFrom ) return;
      scoreTrim( spanPath, [trimFrom, trimTo], clipSp )
        .then( score => { if ( current ) setTrimScore( { key: trimKey, score } ); } )
        .catch( ( ) => undefined );
    }, 400 );
    return ( ) => {
      current = false;
      clearTimeout( timer );
    };
  }, [spanPath, clipSp, trimFrom, trimTo, trimKey] );
  const confidence = ( trimScore?.key === trimKey
    ? trimScore.score
    : null ) ?? clip?.callConfidence ?? clip?.confidence ?? 0;
  // A clip heard minutes ago can be newer than the last drained fix
  useEffect( ( ) => { drainTrackedLocationFixes( ); }, [] );
  const trackPoints = useQuery(
    {
      type: LocationHistoryPoint,
      query: points => points
        .filtered(
          "recordedAt >= $0 && recordedAt <= $1",
          // Tracking only logs a fix after moving, so look as far as it matches.
          new Date( time - MAX_MATCH_GAP_MS ),
          new Date( time + MAX_MATCH_GAP_MS ),
        )
        .sorted( "recordedAt" ),
    },
    [time],
  );
  const usablePoints = useMemo( ( ) => filterUsableTrackedPoints( trackPoints ), [trackPoints] );
  // Where location tracking put us when the clip was heard, else the fix taken then.
  const tracked = interpolateFromUsablePoints( usablePoints, time );
  const location = tracked || clip?.location;
  const day = formatISONoTimezone( new Date( time ) ).slice( 0, 10 );
  const sameDayObs = useQuery( {
    type: Observation,
    query: observations => observations.filtered(
      "observed_on_string BEGINSWITH $0 || time_observed_at BEGINSWITH $0 || observed_on == $0",
      day,
    ),
  }, [day] );
  const taxonId = clip && clipTaxonId( clip );
  const nearbyObs = sameDayObs
    // A clip saved by hand has no ID, so any observation made near then fits.
    .filter( obs => ( clip?.manual || ( taxonId && obs.taxon?.id === taxonId ) )
      && Math.abs( obsTime( obs ) - time ) <= NEARBY_MS )
    .sort( ( a, b ) => Math.abs( obsTime( a ) - time ) - Math.abs( obsTime( b ) - time ) );

  // The observation last made from, or added to with, this clip, while it's still saved
  const madeObs = useQuery( {
    type: Observation,
    query: observations => observations.filtered( "uuid == $0", clip?.observationUuid ?? "" ),
  }, [clip?.observationUuid] )[0];

  if ( !clip ) return <Body3 className="p-5">{t( "This-clip-is-no-longer-saved" )}</Body3>;

  // With `identify`, the observation gets no taxon and Suggestions opens to identify its sound.
  const createObservation = async ( identify = false ) => {
    if ( !span || !AudioBirdId ) return;
    try {
      // Sound.new moves the file, so hand it a copy to keep the clip here.
      const out = `${CachesDirectoryPath}/${uuid.v4( )}.m4a`;
      await AudioBirdId.trimClip( span.path, trim[0], trim[1], out );
      const observation = await Observation.createObsWithSoundPath( `file://${out}` );
      observation.observed_on_string = formatISONoTimezone( new Date( clip.time ) );
      if ( location ) {
        observation.latitude = location.latitude;
        observation.longitude = location.longitude;
        observation.positional_accuracy = location.accuracy;
      }
      // The user's label wins over the model's ID; "no organism" leaves it blank,
      // as does a clip saved by hand, which has no ID.
      const { label, sp } = clip;
      if ( identify || clip.manual ) {
        // No taxon: it's chosen on Suggestions, or by the user on ObsEdit
      } else if ( label?.taxonId ) {
        observation.taxon = { id: label.taxonId, name: label.name };
      } else if ( label?.taxonId !== null ) {
        observation.taxon = { id: sp.taxonId, name: sp.name, preferred_common_name: commonName };
      }
      updateClip( id, { observationUuid: observation.uuid } );
      setObservations( [observation] );
      navigation.navigate( identify
        ? "Suggestions"
        : "ObsEdit" );
    } catch ( e ) {
      setError( t( "Couldnt-create-the-observation-error", { error: ( e as Error ).message } ) );
    }
  };

  const addToObservation = async ( obs: Observation ) => {
    if ( !span || !AudioBirdId ) return;
    try {
      // Sound.new moves the file, so hand it a copy to keep the clip here.
      const out = `${CachesDirectoryPath}/${uuid.v4( )}.m4a`;
      await AudioBirdId.trimClip( span.path, trim[0], trim[1], out );
      const obsSound = await ObservationSound.new( `file://${out}` );
      prepareObsEdit( obs );
      const { currentObservation } = useStore.getState( );
      updateObservations( [Observation.appendObsSounds( [obsSound], currentObservation )] );
      updateClip( id, { observationUuid: obs.uuid } );
      navigation.navigate( "ObsEdit" );
    } catch ( e ) {
      setError( t( "Couldnt-add-the-sound-error", { error: ( e as Error ).message } ) );
    }
  };

  return (
    <ScrollView className="bg-white h-full px-5 pt-4">
      {clip.manual
        ? <Body1>{t( "Saved-clip" )}</Body1>
        : (
          <>
            <Body1>{commonName}</Body1>
            <List2 className="italic">{clip.sp.name}</List2>
          </>
        )}
      <Body3>{formatISOTimestamp( clip.time )}</Body3>
      {!clip.manual && (
        <Body3>
          {t( "X-percent-confidence", { count: Math.round( confidence * 100 ) } )}
        </Body3>
      )}
      {span && (
        <ClipTrimmer
          span={span}
          trim={trim}
          onTrimChange={setTrim}
          sp={clip.sp}
          timeline={clip.timeline}
          heard={clip.manual
            ? {
              place: location
                ? { latitude: location.latitude, longitude: location.longitude }
                : null,
              time: clip.time,
            }
            : undefined}
        />
      )}

      {location
        ? (
          <View className="mt-4 h-[250px] rounded-lg overflow-hidden">
            <Map
              mapHeight={250}
              initialRegion={{
                latitude: location.latitude,
                longitude: location.longitude,
                latitudeDelta: 0.02,
                longitudeDelta: 0.02,
              }}
              mapChildren={(
                <LocationIndicator
                  latitude={location.latitude}
                  longitude={location.longitude}
                  positionalAccuracy={location.accuracy ?? undefined}
                />
              )}
            />
          </View>
        )
        : (
          <Body3 className="mt-4">{t( "No-location-was-recorded-for-this-clip" )}</Body3>
        )}

      {madeObs && (
        <>
          <Body1 className="mt-6">{t( "Observation-from-this-clip" )}</Body1>
          <Pressable
            accessibilityRole="link"
            accessibilityHint={t( "Navigates-to-observation-details" )}
            className="-mx-5"
            onPress={( ) => navigation.navigate( "ObsDetails", { uuid: madeObs.uuid } )}
          >
            <ObsListItem observation={madeObs} currentUser={currentUser} hideObsUploadStatus />
          </Pressable>
        </>
      )}
      <Button
        className="mt-4"
        level="focus"
        text={t( "CREATE-OBSERVATION" )}
        onPress={( ) => createObservation( )}
      />
      <Button
        className="mt-4"
        level="neutral"
        text={t( "IDENTIFY" )}
        onPress={( ) => createObservation( true )}
      />
      {nearbyObs.length > 0 && (
        <Body1 className="mt-6">{t( "Add-to-observation" )}</Body1>
      )}
      {nearbyObs.map( obs => (
        <Pressable
          key={obs.uuid}
          accessibilityRole="button"
          accessibilityHint={t( "Adds-the-clip-to-this-observation" )}
          className="-mx-5 justify-center"
          onPress={( ) => addToObservation( obs )}
        >
          <ObsListItem observation={obs} currentUser={currentUser} hideObsUploadStatus />
          <Body3 className="absolute right-5">
            {formatDelta( obsTime( obs ) - time )}
          </Body3>
        </Pressable>
      ) )}
      {error && <Body3 className="mt-2 text-warningRed">{error}</Body3>}
      {clip.manual && (
        <Button
          className="mt-6"
          level="warning"
          text={t( "DELETE-CLIP" )}
          onPress={( ) => {
            navigation.goBack( );
            deleteClip( id );
          }}
        />
      )}

      <View className="h-20" />
    </ScrollView>
  );
};

export default AudioIdClip;
