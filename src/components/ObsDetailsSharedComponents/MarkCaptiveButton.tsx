import { createComment } from "api/comments";
import { setQualityMetric } from "api/qualityMetrics";
import classnames from "classnames";
import { ActivityIndicator, Body2 } from "components/SharedComponents";
import { Pressable } from "components/styledComponents";
import React, { useRef, useState } from "react";
import { isCaptive } from "sharedHelpers/captive";
import showApiErrorAlert from "sharedHelpers/showApiErrorAlert";
import {
  useAuthenticatedMutation,
  useCurrentUser,
  useTranslation,
} from "sharedHooks";

// Posted publicly as the user's own comment. Not translated, so that what's
// posted is always this exact text.
export const CAPTIVE_COMMENT = "Please tag captive organisms like pets, farm animals, and garden "
  + "plants as captive/cultivated, not wild.";

interface Props {
  observation: {
    uuid?: string;
    captive?: boolean | null;
    captive_flag?: boolean | null;
    comments?: { body?: string | null; user?: { id?: number } | null }[] | null;
    user?: { id?: number } | null;
  };
  onMarked?: ( ) => void;
}

// Votes that someone else's observation isn't wild, and comments to ask them
// to mark captive organisms themselves, in one tap
const MarkCaptiveButton = ( { observation, onMarked }: Props ) => {
  const { t } = useTranslation( );
  const currentUser = useCurrentUser( );
  const { uuid } = observation;
  const [sentUuids, setSentUuids] = useState<string[]>( [] );
  // The same, but updated synchronously, so taps queued up before a render
  // can't post the comment twice
  const sentUuidsRef = useRef<string[]>( [] );
  const updateSentUuids = ( uuids: string[] ) => {
    sentUuidsRef.current = uuids;
    setSentUuids( uuids );
  };

  const { mutate, variables, isPending } = useAuthenticatedMutation(
    async ( params: { uuid: string }, optsWithAuth ) => {
      await setQualityMetric(
        { id: params.uuid, metric: "wild", agree: false },
        optsWithAuth,
      );
      // Only once the vote has gone through, so a failed vote can be tried
      // again without commenting twice
      return createComment( {
        comment: {
          body: CAPTIVE_COMMENT,
          parent_id: params.uuid,
          parent_type: "Observation",
        },
      }, optsWithAuth );
    },
    {
      onSuccess: ( ) => onMarked?.( ),
      onError: ( error, params ) => {
        updateSentUuids( sentUuidsRef.current.filter( sent => sent !== params.uuid ) );
        showApiErrorAlert( error, t );
      },
    },
  );

  if ( !uuid || !currentUser || observation.user?.id === currentUser.id ) return null;

  // The mutation can be for an observation shown before this one
  if ( isPending && variables?.uuid === uuid ) {
    return <ActivityIndicator size={44} />;
  }

  const alreadyMarked = isCaptive( observation )
    || sentUuids.includes( uuid )
    // Others' votes can keep an observation wild after this user's
    || !!observation.comments?.some( comment => (
      comment.user?.id === currentUser.id && comment.body === CAPTIVE_COMMENT
    ) );

  const markCaptive = ( ) => {
    if ( sentUuidsRef.current.includes( uuid ) ) return;
    updateSentUuids( [...sentUuidsRef.current, uuid] );
    mutate( { uuid } );
  };

  return (
    <Pressable
      className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-75"
      disabled={alreadyMarked}
      onPress={markCaptive}
      accessibilityRole="button"
      accessibilityState={{ disabled: alreadyMarked }}
      accessibilityLabel={t( "Mark-as-captive-and-comment" )}
      accessibilityHint={t( "Votes-captive-and-posts-a-comment" )}
      testID="MarkCaptiveButton"
    >
      <Body2
        className={classnames( "underline", alreadyMarked && "text-darkGrayDisabled" )}
        maxFontSizeMultiplier={1.5}
      >
        {t( "Captive" )}
      </Body2>
    </Pressable>
  );
};

export default MarkCaptiveButton;
