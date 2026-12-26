import { useNetInfo } from "@react-native-community/netinfo";
import { createAnnotation, deleteAnnotation } from "api/annotations";
import { INatApiError } from "api/error";
import type { ApiAnnotation, ApiResponse } from "api/types";
import type { AnnotationChoice } from "components/ObsEdit/helpers/annotations";
import {
  getAnnotationTerms,
  getApplicableTerms,
  getChoices,
  getChosenTerms,
  isChosen,
} from "components/ObsEdit/helpers/annotations";
import AnnotationsSheet from "components/ObsEdit/Sheets/AnnotationsSheet";
import { Body3, Button, LabelColonValue } from "components/SharedComponents";
import { View } from "components/styledComponents";
import type { ReactNode } from "react";
import React, { useState } from "react";
import { Alert } from "react-native";
import type { RealmAnnotationPojo, RealmTaxon } from "realmModels/types";
import showApiErrorAlert from "sharedHelpers/showApiErrorAlert";
import { useAuthenticatedMutation, useCurrentUser, useTranslation } from "sharedHooks";

interface Props {
  // The user's own observations are annotated in ObsEdit, which works offline
  belongsToCurrentUser: boolean;
  className?: string;
  heading: ReactNode;
  observation: {
    annotations?: RealmAnnotationPojo[];
    taxon?: RealmTaxon | null;
    uuid: string;
  };
  refetchRemoteObservation?: ( ) => void;
}

const AnnotationsSection = ( {
  belongsToCurrentUser,
  className,
  heading,
  observation,
  refetchRemoteObservation,
}: Props ) => {
  const { t } = useTranslation( );
  const currentUser = useCurrentUser( );
  const { isConnected } = useNetInfo( );
  const [showSheet, setShowSheet] = useState( false );
  // What the user's changes left here. The server takes a moment to include
  // them in the observation, so a refetch right afterwards can lack them.
  const [changed, setChanged] = useState<RealmAnnotationPojo[] | null>( null );
  const annotations = changed || observation.annotations;

  const choices = getChoices( annotations );
  const lockedChoices = getChoices(
    ( annotations || [] ).filter( a => a.user_id !== currentUser?.id ),
  );
  const terms = getAnnotationTerms( t );
  const chosenTerms = getChosenTerms( terms, choices );
  const applicableTerms = getApplicableTerms( terms, observation.taxon, choices );

  const { mutate, isPending } = useAuthenticatedMutation(
    async ( wanted: AnnotationChoice[], optsWithAuth ) => {
      const opts = { api_token: optsWithAuth.api_token ?? undefined };
      let current = [...( annotations || [] )];
      const removed = current.filter( a => a.user_id === currentUser?.id
        && !isChosen( wanted, a.controlled_attribute_id, a.controlled_value_id ) );
      const added = wanted.filter(
        ( { termId, valueId } ) => !isChosen( choices, termId, valueId ),
      );
      // Removals first, because some terms allow only one value. Each step is
      // shown as it's done, so if a later one fails the rest is still right.
      /* eslint-disable no-await-in-loop, no-restricted-syntax */
      for ( const annotation of removed ) {
        try {
          await deleteAnnotation( annotation.uuid, opts );
        } catch ( error ) {
          // Already gone
          if ( !( error instanceof INatApiError && error.status === 404 ) ) throw error;
        }
        current = current.filter( a => a.uuid !== annotation.uuid );
        setChanged( current );
      }
      for ( const { termId, valueId } of added ) {
        const response = await createAnnotation( {
          resource_type: "Observation",
          resource_id: observation.uuid,
          controlled_attribute_id: termId,
          controlled_value_id: valueId,
        }, opts ) as ApiResponse<ApiAnnotation> | null;
        const uuid = response?.results?.[0]?.uuid;
        if ( !uuid ) throw new Error( "No annotation in response" );
        current = [...current, {
          uuid,
          controlled_attribute_id: termId,
          controlled_value_id: valueId,
          user_id: currentUser?.id,
        }];
        setChanged( current );
      }
      /* eslint-enable no-await-in-loop, no-restricted-syntax */
    },
    {
      onError: error => showApiErrorAlert( error, t ),
      onSettled: ( ) => refetchRemoteObservation?.( ),
    },
  );

  const canEdit = !!currentUser
    && !belongsToCurrentUser
    // Not loaded yet, so there's no telling what's there
    && !!annotations
    && applicableTerms.length > 0;

  if ( chosenTerms.length === 0 && !canEdit ) return null;

  const onPressEdit = ( ) => {
    if ( isConnected === false ) {
      Alert.alert( t( "You-are-offline" ), t( "Please-try-again-when-you-are-online" ) );
      return;
    }
    setShowSheet( true );
  };

  return (
    <View className={className} testID="AnnotationsSection">
      {heading}
      <View className="gap-y-[11px]">
        {chosenTerms.map( ( { id, label, value } ) => (
          <LabelColonValue
            key={id}
            label={label}
            value={value}
            LabelComponent={Body3}
            ValueComponent={Body3}
          />
        ) )}
      </View>
      {canEdit && (
        <Button
          className="mt-[17px]"
          text={choices.length > 0
            ? t( "EDIT-ANNOTATIONS" )
            : t( "ADD-ANNOTATIONS" )}
          onPress={onPressEdit}
          disabled={isPending}
          loading={isPending}
        />
      )}
      {showSheet && (
        <AnnotationsSheet
          initialChoices={choices}
          lockedChoices={lockedChoices}
          onPressClose={( ) => setShowSheet( false )}
          terms={applicableTerms}
          updateChoices={wanted => mutate( wanted )}
        />
      )}
    </View>
  );
};

export default AnnotationsSection;
