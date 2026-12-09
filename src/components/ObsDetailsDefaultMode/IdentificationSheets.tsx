import { useNavigation, useRoute } from "@react-navigation/native";
import { createComment } from "api/comments";
import { createIdentification } from "api/identifications";
import type {
  AgreeIdentification,
} from "components/ObsDetailsSharedComponents/hooks/useObsDetailsSharedLogic";
import AgreeWithIDSheet from "components/ObsDetailsSharedComponents/Sheets/AgreeWithIDSheet";
import PotentialDisagreementSheet
  from "components/ObsDetailsSharedComponents/Sheets/PotentialDisagreementSheet";
import {
  TextInputSheet,
  WarningSheet,
} from "components/SharedComponents";
import type { TabStackScreenProps } from "navigation/types";
import { RealmContext } from "providers/contexts";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";
import { Alert, Platform } from "react-native";
import fetchTaxonAndSave from "sharedHelpers/fetchTaxonAndSave";
import type { ObservationWithActivity } from "sharedHelpers/getObservationParticipants";
import getObservationParticipants from "sharedHelpers/getObservationParticipants";
import { MENTION_SUGGESTION_LIMIT } from "sharedHelpers/mentions";
import {
  useAuthenticatedMutation,
  useTranslation,
} from "sharedHooks";

const { useRealm } = RealmContext;

const textInputStyle = Platform.OS === "android"
  ? {
    height: 125,
  }
  : undefined;

interface Taxon extends Record<string, unknown> {
  id: number;
  ancestor_ids: number[];
}

interface ObservationIdentification {
  current?: boolean;
  taxon?: { id: number };
  user?: { id: number };
}

interface Observation extends Record<string, unknown> {
  uuid?: string;
  taxon?: Taxon;
  community_taxon?: Taxon;
  identifications?: ObservationIdentification[];
  prefers_community_taxon: boolean | null;
  user?: NonNullable<ObservationWithActivity["user"]> & {
    prefers_community_taxa: boolean;
  };
  comments?: ObservationWithActivity["comments"];
}

interface Identification {
  taxon?: Taxon;
  body?: string;
  vision?: boolean;
}

interface IdentState {
  showIdentBodySheet: boolean;
  newIdentification: Identification | null;
  showPotentialDisagreementSheet: boolean;
  showSuggestIdSheet: boolean;
  identTaxon?: Taxon | null;
  pendingAutoSubmit: boolean;
}

type IdentAction =
  | { type: "CLEAR_SUGGESTED_TAXON" }
  | { type: "CONFIRM_ID" }
  | { type: "HIDE_EDIT_IDENT_BODY_SHEET" }
  | { type: "HIDE_POTENTIAL_DISAGREEMENT_SHEET" }
  | { type: "SET_NEW_IDENTIFICATION"; taxon?: Taxon; body?: string; vision?: boolean }
  | { type: "SHOW_EDIT_IDENT_BODY_SHEET" }
  | { type: "SHOW_POTENTIAL_DISAGREEMENT_SHEET" }
  | { type: "SUBMIT_IDENTIFICATION" }
  | { type: "HIDE_SUGGESTED_ID_SHEET" };

const initialIdentState: IdentState = {
  showIdentBodySheet: false,
  newIdentification: null,
  showPotentialDisagreementSheet: false,
  showSuggestIdSheet: false,
  identTaxon: null,
  pendingAutoSubmit: false,
};

const CLEAR_SUGGESTED_TAXON = "CLEAR_SUGGESTED_TAXON";
const CONFIRM_ID = "CONFIRM_ID";
const HIDE_EDIT_IDENT_BODY_SHEET = "HIDE_EDIT_IDENT_BODY_SHEET";
const HIDE_POTENTIAL_DISAGREEMENT_SHEET = "HIDE_POTENTIAL_DISAGREEMENT_SHEET";
const SET_NEW_IDENTIFICATION = "SET_NEW_IDENTIFICATION";
const SHOW_EDIT_IDENT_BODY_SHEET = "SHOW_EDIT_IDENT_BODY_SHEET";
const SHOW_POTENTIAL_DISAGREEMENT_SHEET = "SHOW_POTENTIAL_DISAGREEMENT_SHEET";
const SUBMIT_IDENTIFICATION = "SUBMIT_IDENTIFICATION";
const HIDE_SUGGESTED_ID_SHEET = "HIDE_SUGGESTED_ID_SHEET";

export const identReducer = ( state: IdentState, action: IdentAction ): IdentState => {
  switch ( action.type ) {
    case SHOW_POTENTIAL_DISAGREEMENT_SHEET:
      return {
        ...state,
        showPotentialDisagreementSheet: true,
        showSuggestIdSheet: false,
      };
    case SET_NEW_IDENTIFICATION:
      return {
        ...state,
        newIdentification: {
          taxon: action.taxon,
          body: action.body,
          vision: action.vision,
        },
        identTaxon: action.taxon,
      };
    case CONFIRM_ID:
      return { ...state, pendingAutoSubmit: true };
    case HIDE_POTENTIAL_DISAGREEMENT_SHEET:
      return {
        ...state,
        showPotentialDisagreementSheet: false,
        identTaxon: null,
        newIdentification: null,
      };
    case SHOW_EDIT_IDENT_BODY_SHEET:
      return {
        ...state,
        showIdentBodySheet: true,
      };
    case HIDE_EDIT_IDENT_BODY_SHEET:
      return {
        ...state,
        showIdentBodySheet: false,
      };
    case SUBMIT_IDENTIFICATION:
      return {
        ...state,
        showPotentialDisagreementSheet: false,
        showSuggestIdSheet: false,
        showIdentBodySheet: false,
        newIdentification: null,
        identTaxon: null,
        pendingAutoSubmit: false,
      };
    case CLEAR_SUGGESTED_TAXON:
      return { ...state, identTaxon: null };
    case HIDE_SUGGESTED_ID_SHEET:
      return {
        ...state,
        showSuggestIdSheet: false,
        newIdentification: null,
      };
    default:
      return state;
  }
};

interface Props {
  agreeIdentification: AgreeIdentification | null;
  closeAgreeWithIdSheet: () => void;
  confirmRemoteObsWasDeleted?: () => void;
  currentUser?: { id: number } | null;
  handleCommentMutationSuccess: ( data: unknown ) => void;
  handleIdentificationMutationSuccess: ( data: unknown ) => void;
  hideAddCommentSheet: () => void;
  loadActivityItem: () => void;
  observation: Observation;
  remoteObsWasDeleted?: boolean;
  showAddCommentSheet?: boolean;
  showAgreeWithIdSheet: boolean;
}

const IdentificationSheets: React.FC<Props> = ( {
  agreeIdentification,
  closeAgreeWithIdSheet,
  confirmRemoteObsWasDeleted,
  currentUser,
  handleCommentMutationSuccess,
  handleIdentificationMutationSuccess,
  hideAddCommentSheet,
  loadActivityItem,
  observation,
  remoteObsWasDeleted,
  showAddCommentSheet,
  showAgreeWithIdSheet,
}: Props ) => {
  const { params } = useRoute<TabStackScreenProps<"ObsDetails">["route"]>( );
  const navigation = useNavigation<TabStackScreenProps<"ObsDetails">["navigation"]>( );
  const {
    identAt,
    identTaxonId,
    identTaxonFromVision,
    uuid,
  } = params;
  const [state, dispatch] = useReducer( identReducer, initialIdentState );

  const {
    showIdentBodySheet,
    newIdentification,
    showPotentialDisagreementSheet,
    pendingAutoSubmit,
  } = state;

  const realm = useRealm( );
  const { t } = useTranslation( );

  const mentionSuggestions = useMemo(
    ( ) => getObservationParticipants( observation, currentUser?.id, MENTION_SUGGESTION_LIMIT ),
    [observation, currentUser?.id],
  );

  const hasComment = ( newIdentification?.body || "" ).length > 0;

  const showAddCommentHeader = useCallback( ( ) => (
    hasComment
      ? t( "EDIT-COMMENT" )
      : t( "ADD-COMMENT" )
  ), [hasComment, t] );

  const editIdentBody = useCallback( ( ) => dispatch( { type: SHOW_EDIT_IDENT_BODY_SHEET } ), [] );

  const onChangeIdentBody = useCallback( ( body: string ) => dispatch( {
    type: SET_NEW_IDENTIFICATION,
    taxon: newIdentification?.taxon || agreeIdentification?.taxon,
    vision: newIdentification?.vision,
    body,
  } ), [newIdentification?.taxon, newIdentification?.vision, agreeIdentification?.taxon] );

  const onCloseIdentBodySheet = useCallback( ( ) => {
    dispatch( { type: HIDE_EDIT_IDENT_BODY_SHEET } );
  }, [] );

  const showErrorAlert
  = useCallback( ( error: string ) => Alert.alert( "Error", error, [{ text: t( "OK" ) }], {
    cancelable: true,
  } ), [t] );

  const {
    mutate: createIdentificationMutate,
    isPending: isCreateIdPending,
  } = useAuthenticatedMutation(
    createIdentification,
    {
      onSuccess: data => {
        handleIdentificationMutationSuccess( data );
        if ( uuid ) {
          dispatch( { type: CLEAR_SUGGESTED_TAXON } );
        }
      },
      onError: ( e: Error ) => {
        let error = null;
        if ( e ) {
          error = t( "Couldnt-create-identification-error", { error: e.message } );
        } else {
          error = t( "Couldnt-create-identification-unknown-error" );
        }
        showErrorAlert( error );
      },
      onSettled: () => {
        dispatch( { type: SUBMIT_IDENTIFICATION } );
        closeAgreeWithIdSheet( );
        navigation.setParams(
          { identAt: undefined, identTaxonId: undefined, identTaxonFromVision: undefined },
        );
      },
    },
  );

  const hasPotentialDisagreement = useCallback( ( taxon: Taxon | null | undefined ) => {
    // based on disagreement code in iNat web
    // https://github.com/inaturalist/inaturalist/blob/30a27d0eb79dd17af38292785b0137e6024bbdb7/app/webpack/observations/show/ducks/observation.js#L827-L838
    let observationTaxon = observation.taxon;

    const doesNotPreferCommunityTaxon = observation.prefers_community_taxon === false
      || ( observation.user?.prefers_community_taxa === false
      && observation.prefers_community_taxon === null );

    if ( doesNotPreferCommunityTaxon ) {
      observationTaxon = observation.community_taxon || observation.taxon;
    }
    return observationTaxon
        && !!taxon?.id
        && taxon?.id !== observationTaxon.id
        && observationTaxon.ancestor_ids.includes( taxon?.id );
  }, [observation] );

  // Keep a ref so the effect below can read the latest hasPotentialDisagreement
  // without listing it as a dependency (which would cause double-submission when
  // the observation updates synchronously inside onSuccess before onSettled clears
  // the identTaxonId param).
  const hasPotentialDisagreementRef = useRef( hasPotentialDisagreement );
  hasPotentialDisagreementRef.current = hasPotentialDisagreement;

  // Translates identification-related params to local state and shows appropriate sheet
  useEffect( ( ) => {
    let cancelled = false;

    async function handleIdentificationNavigation() {
      if ( !identTaxonId ) {
        dispatch( { type: CLEAR_SUGGESTED_TAXON } );
        return;
      }

      let taxon = realm.objectForPrimaryKey( "Taxon", identTaxonId );
      if ( !taxon ) {
        taxon = await fetchTaxonAndSave( identTaxonId, realm );
      }

      if ( cancelled ) return;

      dispatch( {
        type: SET_NEW_IDENTIFICATION,
        taxon,
        vision: identTaxonFromVision,
      } );

      if ( cancelled ) return;

      const isDisagreement = hasPotentialDisagreementRef.current( taxon );

      if ( isDisagreement ) {
        dispatch( { type: "SHOW_POTENTIAL_DISAGREEMENT_SHEET" } );
      } else {
        dispatch( { type: CONFIRM_ID } );
      }
    }

    handleIdentificationNavigation();

    return () => {
      cancelled = true;
    };
  }, [
    // This should change with every new navigation event back to ObsDetails,
    // so even if identTaxonId doesn't change, e.g. you add an ID of taxon X,
    // cancel, then add another ID of taxon X, we still update the identTaxon
    identAt,
    identTaxonId,
    identTaxonFromVision,
    // hasPotentialDisagreement intentionally omitted: the observation updates
    // synchronously in onSuccess (before onSettled clears identTaxonId), which
    // would retrigger this effect and submit a duplicate identification.
    realm,
  ] );

  const onAgree = useCallback( ( ident: { body?: string; taxon?: { id: number } } ) => {
    const agreeParams = {
      observation_id: observation?.uuid,
      taxon_id: ident.taxon?.id,
      body: ident.body,
    };

    loadActivityItem( );
    createIdentificationMutate( { identification: agreeParams } );
  }, [createIdentificationMutate, observation?.uuid, loadActivityItem] );

  const potentialDisagreeSheetDiscardChanges = useCallback( ( ) => {
    dispatch( { type: HIDE_POTENTIAL_DISAGREEMENT_SHEET } );
  }, [] );

  const doSuggestId = useCallback( ( potentialDisagree?: boolean ) => {
    if ( !newIdentification?.taxon ) {
      throw new Error( "Cannot create an identification without a taxon" );
    }
    const taxonId = newIdentification.taxon.id;
    const alreadyHasId = currentUser?.id && observation.identifications?.some(
      id => id.user?.id === currentUser.id
        && id.taxon?.id === taxonId
        && id.current !== false,
    );
    if ( alreadyHasId ) return;

    // New taxon identification added by user
    const idParams = {
      observation_id: uuid,
      taxon_id: taxonId,
      vision: newIdentification.vision,
      disagreement: potentialDisagree,
      body: newIdentification?.body,
    };

    loadActivityItem( );
    createIdentificationMutate( { identification: idParams } );
  }, [
    createIdentificationMutate,
    currentUser,
    newIdentification,
    observation.identifications,
    uuid,
    loadActivityItem,
  ] );

  useEffect( ( ) => {
    if ( pendingAutoSubmit && newIdentification ) {
      dispatch( { type: SUBMIT_IDENTIFICATION } );
      doSuggestId();
    }
  }, [doSuggestId, newIdentification, pendingAutoSubmit] );

  const onPotentialDisagreePressed = useCallback( ( potentialDisagree?: boolean ) => {
    doSuggestId( potentialDisagree );
  }, [doSuggestId] );

  const { mutate: createCommentMutate } = useAuthenticatedMutation(
    createComment,
    {
      onSuccess: data => handleCommentMutationSuccess( data ),
      onError: ( e: Error ) => {
        let error = null;
        if ( e ) {
          error = t( "Couldnt-create-comment", { error: e.message } );
        } else {
          error = t( "Couldnt-create-comment", { error: t( "Unknown-error" ) } );
        }
        showErrorAlert( error );
      },
    },
  );

  const onCommentAdded = useCallback( ( body: string ) => {
    loadActivityItem( );
    createCommentMutate( {
      comment: {
        body,
        parent_id: uuid,
        parent_type: "Observation",
      },
    } );
  }, [createCommentMutate, uuid, loadActivityItem] );

  const confirmCommentFromCommentSheet = useCallback( ( newComment: string ) => {
    onCommentAdded( newComment );
  }, [onCommentAdded] );

  const addCommentHeaderText = showAddCommentHeader( );

  return (
    <>
      {showAgreeWithIdSheet && agreeIdentification && (
        <AgreeWithIDSheet
          onAgree={onAgree}
          editIdentBody={editIdentBody}
          hidden={showIdentBodySheet}
          loading={isCreateIdPending}
          onPressClose={closeAgreeWithIdSheet}
          identification={{
            taxon: agreeIdentification.taxon,
            body: newIdentification?.body,
          }}
        />
      )}
      {/* AddCommentSheet */}
      {showAddCommentSheet && (
        <TextInputSheet
          buttonText={t( "CONFIRM" )}
          mentionsEnabled
          mentionSuggestions={mentionSuggestions}
          onPressClose={hideAddCommentSheet}
          headerText={addCommentHeaderText}
          textInputStyle={textInputStyle}
          confirm={confirmCommentFromCommentSheet}
        />
      )}
      {/* Sheet for adding comment w/ ID */}
      {showIdentBodySheet && (
        <TextInputSheet
          buttonText={t( "CONFIRM" )}
          mentionsEnabled
          mentionSuggestions={mentionSuggestions}
          onPressClose={onCloseIdentBodySheet}
          headerText={addCommentHeaderText}
          textInputStyle={textInputStyle}
          initialInput={newIdentification?.body}
          confirm={onChangeIdentBody}
        />
      )}
      {showPotentialDisagreementSheet && newIdentification && (
        <PotentialDisagreementSheet
          editIdentBody={editIdentBody}
          hidden={showIdentBodySheet}
          identBody={newIdentification.body}
          loading={isCreateIdPending}
          onPotentialDisagreePressed={onPotentialDisagreePressed}
          onPressClose={potentialDisagreeSheetDiscardChanges}
          newTaxon={newIdentification.taxon}
          oldTaxon={observation.taxon}
        />
      )}
      {/*
        * FWIW, some situations in which this could happen are
        * 1. User loaded obs in explore and it was deleted between then and
          when they tapped on it
        * 2. Some process fetched observations between when they were deleted
          and the search index was updated to reflect that
        *
      */}
      { remoteObsWasDeleted && confirmRemoteObsWasDeleted && (
        <WarningSheet
          onPressClose={confirmRemoteObsWasDeleted}
          headerText={t( "OBSERVATION-WAS-DELETED" )}
          text={t( "Sorry-this-observation-was-deleted" )}
          buttonText={t( "OK" )}
          confirm={confirmRemoteObsWasDeleted}
          loading={false}
        />
      ) }
    </>
  );
};

export default IdentificationSheets;
